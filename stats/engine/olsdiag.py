"""OLS diagnostics taught with regress, following Stata's documented formulas:
predict cooksd / leverage / rstudent, sktest, pnorm, rvfplot, avplots, estat ovtest,
and the stand-alone vif and hettest (Stata's older names for estat vif and estat hettest)."""

from __future__ import annotations

import math

import numpy as np
from scipy import stats as st

from . import fmt
from .data import Dataset, StataError
from .expr import resolve_var
from .result import Result, Table
from .syntax import Command, expand_varlist

RULE = "-" * 78


def _regress(ds: Dataset, what: str) -> dict:
    e = ds.last_est
    if not e or e.get("kind") != "regress":
        raise StataError(f"{what} needs a linear regression first: run regress (or quietly regress) before it")
    return e


def influence(e: dict):
    """Leverage h, residuals, Cook's distance and studentized residuals on the estimation sample (unweighted OLS).
    Stata: cooksd = e²h / (k s² (1-h)²); rstudent = e / (s₍ᵢ₎ √(1-h)); k = number of estimated coefficients."""
    if e.get("w") is not None:
        raise StataError("Cook's distance, leverage and studentized residuals are not available after a weighted regression")
    X, y, b = e["X"], np.asarray(e["yv"], dtype=float), e["b"]
    res = y - X @ b
    n = len(y)
    k = int(np.linalg.matrix_rank(X))
    XtX_inv = np.linalg.pinv(X.T @ X)
    h = np.einsum("ij,jk,ik->i", X, XtX_inv, X)
    s2 = float((res**2).sum() / (n - k))
    one_h = np.clip(1 - h, 1e-12, None)
    cooksd = res**2 * h / (k * s2 * one_h**2)
    s2_i = ((n - k) * s2 - res**2 / one_h) / (n - k - 1)
    rstudent = res / np.sqrt(np.clip(s2_i, 1e-300, None) * one_h)
    return {"h": h, "res": res, "cooksd": cooksd, "rstudent": rstudent, "fitted": X @ b, "n": n, "k": k}


# ───────────── sktest ─────────────


def sk_parts(x: np.ndarray) -> dict:
    """D'Agostino, Belanger & D'Agostino (1990) skewness and kurtosis tests with Royston's (1991) adjustment of the
    joint chi-squared, as in Stata's sktest."""
    x = np.asarray(x, dtype=float)
    n = len(x)
    if n < 8:
        raise StataError("sktest needs at least 8 observations")
    d = x - x.mean()
    m2, m3, m4 = (d**2).mean(), (d**3).mean(), (d**4).mean()
    b1 = m3 / m2**1.5  # sample skewness, √b₁
    b2 = m4 / m2**2  # sample kurtosis
    # skewness (D'Agostino 1970)
    Y = b1 * math.sqrt((n + 1) * (n + 3) / (6 * (n - 2)))
    beta2 = 3 * (n * n + 27 * n - 70) * (n + 1) * (n + 3) / ((n - 2) * (n + 5) * (n + 7) * (n + 9))
    W2 = -1 + math.sqrt(2 * (beta2 - 1))
    delta = 1 / math.sqrt(math.log(math.sqrt(W2)))
    alpha = math.sqrt(2 / (W2 - 1))
    z1 = delta * math.log(Y / alpha + math.sqrt((Y / alpha) ** 2 + 1))
    # kurtosis (Anscombe & Glynn 1983)
    eb2 = 3 * (n - 1) / (n + 1)
    vb2 = 24 * n * (n - 2) * (n - 3) / ((n + 1) ** 2 * (n + 3) * (n + 5))
    xk = (b2 - eb2) / math.sqrt(vb2)
    sb1 = 6 * (n * n - 5 * n + 2) / ((n + 7) * (n + 9)) * math.sqrt(6 * (n + 3) * (n + 5) / (n * (n - 2) * (n - 3)))
    A = 6 + 8 / sb1 * (2 / sb1 + math.sqrt(1 + 4 / sb1**2))
    t = (1 - 2 / A) / (1 + xk * math.sqrt(2 / (A - 4)))
    z2 = ((1 - 2 / (9 * A)) - np.sign(t) * abs(t) ** (1 / 3)) / math.sqrt(2 / (9 * A))
    p_skew = float(2 * st.norm.sf(abs(z1)))
    p_kurt = float(2 * st.norm.sf(abs(z2)))
    # joint test with Royston's adjustment
    K2 = z1 * z1 + z2 * z2
    zc2 = -st.norm.ppf(st.chi2.sf(K2, 2))
    logn = math.log(n)
    cut = 0.55 * n**0.2 - 0.21
    a1 = (-5 + 3.46 * logn) * math.exp(-1.37 * logn)
    bb1 = 1 + (0.854 - 0.148 * logn) * math.exp(-0.55 * logn)
    b2mb1 = 2.13 / (1 - 2.37 * logn)
    a2 = a1 - b2mb1 * cut * cut
    bb2 = b2mb1 + bb1
    if zc2 < -1:
        z = zc2
    elif zc2 < cut:
        z = a1 + bb1 * zc2
    else:
        z = a2 + bb2 * zc2
    p_joint = float(st.norm.sf(z))
    chi2 = float(-2 * math.log(p_joint)) if p_joint > 0 else float("inf")
    return {"n": n, "skewness": float(b1), "kurtosis": float(b2), "p_skew": p_skew, "p_kurt": p_kurt, "chi2": chi2, "p": p_joint}


def sktest(ds: Dataset, cmd: Command) -> Result:
    names = expand_varlist(cmd.args, ds.df)
    if not names:
        raise StataError("use: sktest varlist")
    lines = ["", "                    Skewness and kurtosis tests for normality", "                                                         ----- Joint test -----",
             "    Variable |       Obs   Pr(skewness)   Pr(kurtosis)   Adj chi2(2)  Prob>chi2", "-------------+" + "-" * 65]
    rows, summ, notes = [], {}, []
    from .statcmds import sample

    for v in names:
        sub = sample(ds, cmd, [v])
        x = sub[v].astype(float).to_numpy()
        r = sk_parts(x)
        lines.append(f"{v[:12]:>12} | {r['n']:>9,} {r['p_skew']:>14.4f} {r['p_kurt']:>14.4f} {r['chi2']:>13.2f} {r['p']:>10.4f}")
        rows.append([v, f"{r['n']:,}", fmt.apa_p(r["p_skew"]), fmt.apa_p(r["p_kurt"]), fmt.apa_num(r["chi2"]), fmt.apa_p(r["p"])])
        summ[v] = r
        if r["p"] < 0.05:
            notes.append(f"{v} is not normally distributed (sktest χ²(2) = {r['chi2']:.2f}, p {('< .001' if r['p'] < 0.001 else '= ' + fmt.apa_p(r['p']))})."
                         + (f" With N = {r['n']:,} this matters little for regression estimates (central limit theorem)." if r["n"] >= 200 else " In a small sample, consider transforming the outcome or a stricter alpha (.01)."))
    t = Table("Skewness and kurtosis tests for normality", ["Variable", "N", "p (skewness)", "p (kurtosis)", "Adj. χ²(2)", "p"], rows,
              note="H₀: the variable is normally distributed (D'Agostino, Belanger & D'Agostino test with Royston's adjustment).")
    return Result(log="\n".join(lines), tables=[t], notes=notes, summary={"test": "sktest", "results": summ})


# ───────────── vif / hettest (Stata's older names) ─────────────


def vif(ds: Dataset, cmd: Command) -> Result:
    from .postest import _vif

    _regress(ds, "vif")
    return _vif(ds)


def hettest(ds: Dataset, cmd: Command) -> Result:
    from .postest import _hettest

    _regress(ds, "hettest")
    if cmd.args.strip():
        raise StataError("hettest here tests on the fitted values (Stata's default). For the predictors, use: estat hettest, rhs")
    return _hettest(ds, cmd)


# ───────────── RESET ─────────────


def ovtest(ds: Dataset, cmd: Command) -> Result:
    """Ramsey RESET: adds ŷ², ŷ³, ŷ⁴ to the model and tests them jointly (Stata: estat ovtest)."""
    e = _regress(ds, "estat ovtest")
    if e.get("w") is not None:
        raise StataError("estat ovtest is not available after a weighted regression here")
    X, y = e["X"], np.asarray(e["yv"], dtype=float)
    fitted = X @ e["b"]
    f = (fitted - fitted.min()) / (fitted.max() - fitted.min() or 1)  # rescaled for numerical stability (same F)
    Xu = np.column_stack([X, f**2, f**3, f**4])
    rss_r = float(((y - fitted) ** 2).sum())
    bu, *_ = np.linalg.lstsq(Xu, y, rcond=None)
    rss_u = float(((y - Xu @ bu) ** 2).sum())
    n = len(y)
    q = int(np.linalg.matrix_rank(Xu)) - int(np.linalg.matrix_rank(X))
    df2 = n - int(np.linalg.matrix_rank(Xu))
    if q <= 0 or df2 <= 0:
        raise StataError("estat ovtest can't be computed for this model")
    F = ((rss_r - rss_u) / q) / (rss_u / df2)
    p = float(st.f.sf(F, q, df2))
    lines = ["", "Ramsey RESET test for omitted variables", f"Omitted: Powers of fitted values of {e['y']}", "", "H0: Model has no omitted variables", "",
             f"F({q}, {df2}) = {F:>8.2f}", f"    Prob > F = {p:>8.4f}"]
    notes = ["The RESET test suggests the functional form may be wrong (p < .05): look at rvfplot for a curve, and consider a squared term or a missing variable."] if p < 0.05 else []
    t = Table("Ramsey RESET test", ["Test", "F", "df", "p"], [["No omitted variables (H₀)", fmt.apa_num(F), f"{q}, {df2:,}", fmt.apa_p(p)]])
    return Result(log="\n".join(lines), tables=[t], notes=notes, summary={"test": "RESET", "F": F, "df": [q, df2], "p": p})


# ───────────── graphs ─────────────


def _labels(ds: Dataset, e: dict, cmd: Command):
    lab = cmd.opt("mlabel")
    if not lab:
        return None
    v = resolve_var(str(lab).strip(), ds.df)
    rows = e.get("sample")
    if rows is None:
        raise StataError("mlabel() needs the model to be run again (regress) in this session")
    return [str(ds.value_label(v, x)) if x == x else "" for x in ds.df.loc[rows, v].to_numpy()]


def _scatter(ax, x, y, labels=None):
    from .graphs import PALETTE

    ax.scatter(x, y, s=10 if len(x) > 500 else 18, facecolors="none" if len(x) <= 500 else PALETTE[0], edgecolors=PALETTE[0], linewidths=0.8, alpha=0.6 if len(x) > 500 else 1)
    if labels:
        for xi, yi, t in zip(x, y, labels):
            ax.annotate(t, (xi, yi), fontsize=6.5, color="#333", xytext=(2, 2), textcoords="offset points")


def rvfplot(ds: Dataset, cmd: Command) -> Result:
    from .graphs import _fig, _png, _q

    e = _regress(ds, "rvfplot")
    X, y = e["X"], np.asarray(e["yv"], dtype=float)
    fitted = X @ e["b"]
    res = y - fitted
    fig, ax = _fig()
    _scatter(ax, fitted, res, _labels(ds, e, cmd))
    yl = cmd.opt("yline")
    if yl is not None and str(yl).strip() != "":
        for v in str(yl).replace(",", " ").split():
            try:
                ax.axhline(float(v), color="#5e5e5e", linewidth=0.9)
            except ValueError:
                pass
    ax.set_xlabel(_q(cmd.opt("xtitle")) or "Fitted values")
    ax.set_ylabel(_q(cmd.opt("ytitle")) or "Residuals")
    title = _q(cmd.opt("title"))
    if title:
        ax.set_title(title)
    img = _png(fig, "Residuals versus fitted values")
    return Result(log="(graph: residual-versus-fitted plot)", images=[img], summary={"graph": "rvfplot", "n": len(res)})


def pnorm(ds: Dataset, cmd: Command) -> Result:
    """Standardized normal probability plot: Φ((x₍ᵢ₎ − mean)/sd) against i/(N+1)."""
    from .graphs import _fig, _png
    from .statcmds import sample

    names = expand_varlist(cmd.args, ds.df)
    if len(names) != 1:
        raise StataError("use: pnorm varname")
    v = names[0]
    x = np.sort(sample(ds, cmd, [v])[v].astype(float).to_numpy())
    n = len(x)
    if n < 3:
        raise StataError("pnorm needs at least 3 observations")
    emp = np.arange(1, n + 1) / (n + 1)
    nor = st.norm.cdf((x - x.mean()) / x.std(ddof=1))
    fig, ax = _fig()
    _scatter(ax, emp, nor)
    ax.plot([0, 1], [0, 1], color="#5e5e5e", linewidth=0.9)
    ax.set_xlim(0, 1)
    ax.set_ylim(0, 1)
    ax.set_xlabel("Empirical P[i] = i/(N+1)")
    ax.set_ylabel(f"Normal F[({v}-m)/s]")
    img = _png(fig, f"Standardized normal probability plot of {v}")
    return Result(log=f"(graph: standardized normal probability plot of {v})", images=[img], summary={"graph": "pnorm", "var": v, "n": n})


def _col_names(ds: Dataset, e: dict) -> list[str]:
    """The design columns' Stata names (2.region, c.x#1.d), shared with estat vif."""
    from .statcmds import level_label

    def code(var: str, lab: str) -> str:
        levels, _ = e["levels"].get(var, ([], None))
        for lv in levels:
            if level_label(ds, var, lv) == lab:
                return str(int(lv)) if float(lv).is_integer() else str(lv)
        return lab

    names = []
    for g, l in e["keep"]:
        if not g:
            names.append(l)
            continue
        gv, lv = g.split("#"), l.split("#")
        parts, k = [], 0
        for v in gv:
            if v.startswith("c."):
                parts.append(v)
            else:
                parts.append(f"{code(v, lv[k])}.{v}")
                k += 1
        names.append("#".join(parts))
    return names


def avplots(ds: Dataset, cmd: Command) -> Result:
    """Added-variable plots for every predictor: residuals of y and of x_j, each on the other predictors."""
    from .graphs import PALETTE, _png

    import matplotlib.pyplot as plt

    e = _regress(ds, "avplots")
    X, y = e["X"], np.asarray(e["yv"], dtype=float)
    names = _col_names(ds, e)
    k = X.shape[1] - 1
    if k < 1:
        raise StataError("avplots needs at least one predictor")
    se = np.sqrt(np.diag(e["V"]))
    labels = _labels(ds, e, cmd)
    cols = math.ceil(math.sqrt(k))
    rows = math.ceil(k / cols)
    fig, axes = plt.subplots(rows, cols, figsize=(3.1 * cols, 2.6 * rows), squeeze=False)
    for j in range(k):
        ax = axes[j // cols][j % cols]
        others = np.delete(X, j, axis=1)
        P = others @ np.linalg.pinv(others)
        ey = y - P @ y
        ex = X[:, j] - P @ X[:, j]
        _scatter(ax, ex, ey, labels)
        slope = float((ex @ ey) / (ex @ ex)) if ex @ ex > 0 else 0.0
        xs = np.array([ex.min(), ex.max()])
        ax.plot(xs, slope * xs, color=PALETTE[1], linewidth=1)
        b, s = float(e["b"][j]), float(se[j])
        ax.set_title(f"coef = {b:.7g}, se = {s:.7g}, t = {b / s if s else float('nan'):.2f}", fontsize=7.5, color="#333")
        ax.set_xlabel(f"e( {names[j]} | X )", fontsize=8)
        ax.set_ylabel(f"e( {e['y']} | X )", fontsize=8)
        ax.tick_params(labelsize=7)
    for j in range(k, rows * cols):
        axes[j // cols][j % cols].set_visible(False)
    fig.tight_layout()
    img = _png(fig, "Added-variable plots")
    img["width"], img["height"] = 1100, int(1100 * rows * 2.6 / (cols * 3.1))
    return Result(log="(graph: added-variable plots)", images=[img], summary={"graph": "avplots", "predictors": names[:k]})
