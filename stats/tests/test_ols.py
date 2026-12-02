"""The OLS analyst, end to end through the engine API: every stage's commands run, the replayed history
reproduces the state, and the tables and text carry the engine's own numbers."""

from pathlib import Path

import numpy as np
import pytest
import statsmodels.formula.api as smf
from fastapi.testclient import TestClient

import main
from engine.data import load_bytes

SAMPLE = Path(__file__).resolve().parents[1] / "sample" / "ghana_households_simulated.dta"
H = {"X-Stats-Key": "k"}


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setattr(main, "KEY", "k")
    base = load_bytes(SAMPLE.read_bytes(), "s.dta")
    monkeypatch.setattr(main, "fetch", lambda _id: base)
    main.STATES.items.clear()
    return TestClient(main.app)


SPEC = {
    "dv": "wellbeing",
    "vars": [
        {"name": "age", "level": "interval", "role": "focal"},
        {"name": "urban", "level": "binary", "role": "focal", "base": 0},
        {"name": "educ", "level": "ordinal", "asContinuous": True, "role": "control"},
        {"name": "region", "level": "nominal", "role": "control", "base": 1},
        {"name": "inc", "level": "interval", "role": "control"},
    ],
    "interaction": {"x": "age", "z": "urban"},
    "sampleIf": "",
    "alpha": 0.05,
    "vifCut": 10,
    "mode": "general",
    "labels": {"wellbeing": "Wellbeing score", "age": "Age", "urban": "Urban", "educ": "Education", "region": "Region", "inc": "Household income"},
    "remedies": {"robust": True, "dropInfluential": False},
}


def post(client, body):
    r = client.post("/ols", headers=H, json={"datasetId": "d", **body})
    assert r.status_code == 200, r.text
    return r.json()


def test_full_pipeline(client):
    prof = post(client, {"action": "profile", "names": ["wellbeing", "urban", "region", "educ", "income"]})["profile"]
    lv = {p["name"]: p["suggested"] for p in prof}
    assert lv == {"wellbeing": "interval", "urban": "binary", "region": "nominal", "educ": "ordinal", "income": "interval"}

    # C: income's 99999 is a missing code: recoded into a new variable, the original kept
    hist: list[str] = []
    prev = post(client, {"action": "preview", "stage": "prepare", "items": [{"name": "income", "missing": [99999], "newName": "inc", "label": "Household income"}]})
    assert prev["commands"][0] == "recode income (99999=.), gen(inc)"
    r = post(client, {"action": "prepare", "history": hist, "items": [{"name": "income", "missing": [99999], "newName": "inc", "label": "Household income"}]})
    assert all(x["ok"] for x in r["results"]) and r["changed"]
    hist += r["kept"]

    # D
    r = post(client, {"action": "describe", "history": hist, "spec": SPEC})
    assert all(x["ok"] for x in r["results"]), [x for x in r["results"] if not x["ok"]]
    hist += r["kept"]
    t1 = r["payload"]["table1"]
    n = r["payload"]["n"]
    base = load_bytes(SAMPLE.read_bytes(), "s.dta").df
    base.loc[base.income == 99999, "income"] = np.nan
    model_df = base.dropna(subset=["wellbeing", "age", "urban", "educ", "region", "income"])
    assert n == len(model_df)
    assert t1["rows"][0][2] == f"{model_df.wellbeing.mean():.2f}"

    # E
    r = post(client, {"action": "screen", "history": hist, "spec": SPEC})
    tests = {t["var"]: t["test"] for t in r["payload"]["tests"]}
    assert tests == {"age": "pwcorr", "urban": "ttest", "educ": "anova", "region": "anova", "inc": "pwcorr"}

    # F
    r = post(client, {"action": "models", "history": hist, "spec": SPEC})
    models = r["payload"]["models"]
    assert [m["command"] for m in models][1:] == ["regress wellbeing c.age i.urban educ ib1.region inc", "regress wellbeing c.age##i.urban educ ib1.region inc"]
    ref = smf.ols("wellbeing ~ age + urban + educ + C(region) + income", data=model_df).fit()
    main_m = models[1]
    assert main_m["r2"] == pytest.approx(ref.rsquared, rel=1e-9)
    b_age = next(c for c in main_m["coefs"] if c["stata"] == "age")
    assert b_age["b"] == pytest.approx(ref.params["age"], rel=1e-9)

    # G: on the main-effects model, never the interaction
    prev = post(client, {"action": "preview", "stage": "diagnose", "spec": SPEC})
    assert not any("##" in c for c in prev["commands"])
    r = post(client, {"action": "diagnose", "history": hist, "spec": SPEC})
    assert all(x["ok"] for x in r["results"]), [x for x in r["results"] if not x["ok"]]
    hist += r["kept"]
    diag = r["payload"]
    keys = [c["key"] for c in diag["checks"]]
    assert keys == ["multicollinearity", "influence", "heteroskedasticity", "normality", "specification"]
    imgs = [i for x in r["results"] for i in x.get("images") or []]
    assert len(imgs) == 4  # avplots, rvfplot, histogram, pnorm

    # H
    spec = {**SPEC, "diagnostics": diag}
    r = post(client, {"action": "final", "history": hist, "spec": spec})
    p = r["payload"]
    assert r["commands"] == ["regress wellbeing c.age##i.urban educ ib1.region inc, robust"]
    ref = smf.ols("wellbeing ~ age * urban + educ + C(region) + income", data=model_df).fit(cov_type="HC1")
    ib = next(c for c in p["model"]["coefs"] if "#" in c["stata"])
    assert ib["b"] == pytest.approx(ref.params["age:urban"], rel=1e-8)
    assert ib["se"] == pytest.approx(ref.bse["age:urban"], rel=1e-6)
    rows = p["table3"]["rows"]
    assert rows[-2][0] == "N" and rows[-1][0] == "R²" and not any(r_[0] == "Constant" for r_ in rows)
    assert p["table3"]["note"].startswith("Note. Robust standard errors")
    # the significance gate: a term above alpha is named and not interpreted
    for t in p["interpretation"]["terms"]:
        c = next(c for c in p["model"]["coefs"] if c["stata"] == t["stata"])
        assert t["significant"] == (c["p"] <= 0.05)
        if not t["significant"]:
            assert "not interpreted" in t["text"]
    assert "robust standard errors" in p["diagnosticsText"] or "did not indicate heteroskedasticity" in p["diagnosticsText"]
    assert p["table3Png"] and p["lay"]

    # the replayed history alone rebuilds the same state (the do-file is complete)
    r = client.post("/run", headers=H, json={"datasetId": "d", "history": hist, "commands": ["summarize analytic cooksd"]}).json()
    assert r["results"][0]["ok"]


def test_binary_outcome_is_refused():
    from engine.ols import ols_allowed

    assert ols_allowed("binary", 2)[0] is False
    assert ols_allowed("ordinal", 7)[0] is True
    assert ols_allowed("ordinal", 3)[0] is False
