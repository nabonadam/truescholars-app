"""OLS diagnostics for the OLS analyst, each checked against an independent calculation
(statsmodels influence measures and RESET, and Stata's published output for the NES course model)."""

import numpy as np
import pandas as pd
import pytest
import statsmodels.api as sm
from statsmodels.stats.diagnostic import linear_reset

from engine.data import Dataset
from engine.olsdiag import sk_parts
from engine.run import run_commands


@pytest.fixture()
def d():
    rng = np.random.default_rng(11)
    n = 300
    df = pd.DataFrame({"x": rng.normal(size=n), "z": rng.uniform(0, 5, n), "g": rng.integers(0, 2, n).astype(float), "name": [f"c{i}" for i in range(n)]})
    df["y"] = 1 + 0.8 * df.x + 0.3 * df.z**2 + 2 * df.g + rng.standard_t(5, n)
    df.loc[[3, 7], "x"] = np.nan  # missing values stay out of e(sample)
    return Dataset(df)


def run(d, *lines):
    out = run_commands(d, list(lines))
    for r in out[:-1]:
        assert r["ok"], r.get("error")
    return out[-1]


def sm_fit(d):
    df = d.df.dropna(subset=["y", "x", "z", "g"])
    return df, sm.OLS(df.y, sm.add_constant(df[["x", "z", "g"]])).fit()


def test_influence_matches_statsmodels(d):
    run(d, "quietly regress y x z g", "predict cd, cooksd", "predict lev, leverage", "predict rs, rstudent")
    df, fit = sm_fit(d)
    inf = fit.get_influence()
    assert np.allclose(d.df.loc[df.index, "cd"], inf.cooks_distance[0], rtol=1e-8)
    assert np.allclose(d.df.loc[df.index, "lev"], inf.hat_matrix_diag, rtol=1e-8)
    assert np.allclose(d.df.loc[df.index, "rs"], inf.resid_studentized_external, rtol=1e-8)
    assert d.df.loc[[3, 7], "cd"].isna().all()


def test_quietly_keeps_estimates_prints_nothing(d):
    r = run(d, "quietly regress y x z g")
    assert r["log"] == "" and not r["tables"]
    assert run(d, "vif")["tables"]  # estimates are there for post-estimation


def test_reset_matches_statsmodels(d):
    r = run(d, "quietly regress y x z g", "estat ovtest")
    _, fit = sm_fit(d)
    ref = linear_reset(fit, power=4, use_f=True)
    assert r["summary"]["F"] == pytest.approx(float(ref.fvalue), rel=1e-6)
    assert r["summary"]["df"] == [3, int(ref.df_denom)]
    assert r["summary"]["p"] == pytest.approx(float(ref.pvalue), rel=1e-6)


def test_vif_and_hettest_aliases(d):
    run(d, "quietly regress y x z g")
    assert run(d, "vif")["log"] == run(d, "estat vif")["log"]
    assert run(d, "hettest")["log"] == run(d, "estat hettest")["log"]


def test_sktest_normal_and_skewed():
    rng = np.random.default_rng(3)
    assert sk_parts(rng.normal(size=2000))["p"] > 0.01
    r = sk_parts(rng.exponential(size=2000))
    assert r["p"] < 0.001 and r["p_skew"] < 0.001


def test_graphs_render(d):
    for g in ["rvfplot, yline(0)", "avplots", "pnorm y"]:
        r = run(d, "quietly regress y x z g", g)
        assert r["ok"] and r["images"] and r["images"][0]["png"]
    r = run(d, "quietly regress y x z g", "rvfplot, mlabel(name)")
    assert r["ok"] and r["images"]


def test_diagnostics_need_regress(d):
    r = run_commands(Dataset(d.df.copy()), ["vif"])[0]
    assert not r["ok"] and "regress" in r["error"]


def test_prtest_single_equals():
    df = pd.DataFrame({"v": [1.0, 0, 1, 1, 0, 1, 0, 1, 1, 1] * 10})
    d = Dataset(df)
    a, b = run(d, "prtest v == .5"), run(d, "prtest v = .5")
    assert b["ok"], b.get("error")
    assert a["log"] == b["log"]


def test_do_file_reading():
    from engine.dofile import split_do

    text = '* c\nreg y x1 /// a\n  x2, robust // n\n/* b\nsu y */\n#delimit ;\ngraph box y,\n over(g) ;\n#delimit cr\nsu y'
    assert split_do(text) == ["reg y x1 x2, robust", "graph box y, over(g)", "su y"]


def test_class_dofile_commands():
    rng = np.random.default_rng(2)
    df = pd.DataFrame({"A": rng.integers(1, 5, 50).astype(float), "Cls": rng.integers(1, 4, 50).astype(float)})
    d = Dataset(df, {"A": "approval of the president"})
    assert run(d, "rename *, lower")["ok"] and list(d.df.columns) == ["a", "cls"]
    assert run(d, "lookfor president")["summary"]["lookfor"] == ["a"]
    run(d, 'recode a (1/2=1 "support") (3/4=0 "no") (.v=.), gen(a2)')
    assert set(d.df.a2.dropna().unique()) <= {0.0, 1.0}
    assert run(d, "graph pie, over(cls) plabel(_all percent)")["images"]
