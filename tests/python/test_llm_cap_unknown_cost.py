"""The dollar cap holds when the cost of a call comes back unknown, across functions, and the replay of an id stays on its function.
A FAKE client only: no test reaches a model."""

import sqlite3
import time
import types
import uuid

import pytest

import sys
from test_llm import L, api_module  # noqa: F401  (loads the plugin modules)

U = sys.modules["_officecraft_http.usage"]
snapshot = sys.modules["_officecraft_http.snapshot"]

FICHE = {"left": "#112233", "back": "#112233", "wainscot": "#112233", "seam": "#112233", "sofa": "#112233", "cushion": "#112233",
         "cabinets": "#112233", "desk": "#112233", "floor": "planks", "view": "city", "planks": ["#112233"] * 4}


def uid(n):
    return str(uuid.UUID(int=n, version=4))


SAME = uid(300)


class Store(dict):
    def get(self, k, d=None):
        return super().get(k, d)

    def set(self, k, v):
        self[k] = v


class Readers:
    def profiles(self):
        return [{"name": "bob", "description": "writes docs", "skills": {}}]

    def boards(self):
        return []


def engine(cost_fn, price, models=None, features=("decor",)):
    store = Store()
    e = L.Engine(store=lambda: store, readers=Readers(), cost_fn=cost_fn, price_fn=lambda m, p: price)
    calls = []

    def complete_structured(**kw):
        calls.append(kw["schema_name"])
        parsed = FICHE if kw["schema_name"] == "officecraft_decor" else {"description": "Writes the docs of the team.", "changes": []}
        return types.SimpleNamespace(parsed=parsed, model="vendor/model", provider="openrouter",
                                     usage=types.SimpleNamespace(input_tokens=1, output_tokens=1, cache_read_tokens=0, cache_write_tokens=0))

    e.attach(types.SimpleNamespace(complete_structured=complete_structured), True, has_capability=lambda c: True)
    e.save_settings({"features": {f: True for f in features}, "capUsd": 1.0, "callCap": 300,
                     "models": models or {"light": None, "strong": None}})
    return e, calls


def test_a_successful_call_with_an_unknown_cost_on_a_known_price_is_counted_at_the_worst_cost():
    price = {"input": 100.0, "output": 400.0, "request": 0.0}
    e, calls = engine(lambda r: (None, "unknown"), price, {"light": {"provider": "openrouter", "model": "vendor/model"}, "strong": None})
    worst = L.worst_cost(price, 3000, L.max_tokens_for("decor", {"via": "model"}))
    done = 0
    for i in range(30):
        st, ans = e.run("decor", L.DecorIn(id=uid(i), style=f"style {i}"))
        done += ans["result"] == "done"
    sp = e.spend()
    assert done >= 1 and sp["usd"] > 0, (done, sp["usd"])
    # exposure: what was really called is at most one call past the cap
    assert sp["usd"] - worst <= 1.0 + 1e-9
    assert done <= 1.0 / worst + 1, (done, worst)   # the exposure is the cap plus at most one call


def test_the_cost_shown_for_that_call_is_not_invented():
    price = {"input": 100.0, "output": 400.0, "request": 0.0}
    e, _ = engine(lambda r: (None, "unknown"), price, {"light": {"provider": "openrouter", "model": "vendor/model"}, "strong": None})
    _, ans = e.run("decor", L.DecorIn(id=uid(100), style="s"))
    assert ans["result"] == "done" and ans.get("cost") is None


def test_on_the_default_route_the_guard_takes_the_largest_known_estimate_of_any_function():
    costs = iter([0.9, 0.9, 0.9])
    e, calls = engine(lambda r: (next(costs), "estimated"), None, features=("decor", "revise"))
    out = []
    for feat, body in (("decor", L.DecorIn(id=uid(201), style="x")), ("revise", L.ReviseIn(id=uid(202), profile="bob")),
                       ("decor", L.DecorIn(id=uid(203), style="y"))):
        out.append(e.run(feat, body)[1])
    # decor 0.9 -> revise: 0.9 + last(decor) 0.9 > 1.0 is refused (the estimate of the other function counts)
    assert [o["result"] for o in out[:2]] == ["done", "refused"], out
    assert e.spend()["usd"] <= 1.0


def test_the_answer_kept_for_an_id_is_the_answer_of_that_function_only():
    e, calls = engine(lambda r: (0.0, "estimated"), None, features=("decor", "revise"))
    first = e.run("decor", L.DecorIn(id=SAME, style="x"))[1]
    other = e.run("revise", L.ReviseIn(id=SAME, profile="bob"))[1]
    assert first["feature"] == "decor" and other["feature"] == "revise"
    assert calls == ["officecraft_decor", "officecraft_revise"]
    # the same id on the same function is still replayed, nothing is called again
    e.run("decor", L.DecorIn(id=SAME, style="x"))
    assert len(calls) == 2


# ------------------------------------------------------------------ prices
def test_a_failed_price_lookup_is_not_kept(monkeypatch):
    seen = []

    def flaky(model, provider):
        seen.append(1)
        if len(seen) == 1:
            raise OSError("network down")
        return True, "provider_models_api"

    monkeypatch.setattr(U, "hermes_route_price", flaky)
    U.forget_prices()
    assert U.route_price("openai/gpt-x", "openrouter")["priced"] is False
    assert U.route_price("openai/gpt-x", "openrouter")["priced"] is True and len(seen) == 2


def test_an_unknown_price_expires(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(U, "_now", lambda: now[0])
    seen = []
    monkeypatch.setattr(U, "hermes_route_price", lambda m, p: (seen.append(1) or len(seen) > 1, None))
    U.forget_prices()
    assert U.route_price("m", "p")["priced"] is False
    assert U.route_price("m", "p")["priced"] is False and len(seen) == 1
    now[0] += U.UNPRICED_TTL_S + 1
    assert U.route_price("m", "p")["priced"] is True


def test_the_price_lookups_respect_the_read_budget(monkeypatch, tmp_path):
    def slow(model, provider):
        time.sleep(1.0)
        return True, "provider_models_api"

    monkeypatch.setattr(U, "hermes_route_price", slow)
    U.forget_prices()
    db = tmp_path / "state.db"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE sessions (id TEXT, started_at REAL, api_call_count INT, input_tokens INT, output_tokens INT)")
    con.execute("CREATE TABLE session_model_usage (session_id TEXT, model TEXT, billing_provider TEXT, task TEXT, api_call_count INT, "
                "input_tokens INT, output_tokens INT, estimated_cost_usd REAL)")
    for i in range(5):
        con.execute("INSERT INTO sessions VALUES (?,?,?,?,?)", (f"s{i}", 1000 + i, 1, 10, 10))
        con.execute("INSERT INTO session_model_usage VALUES (?,?,?,?,?,?,?,?)", (f"s{i}", f"m{i}", "openrouter", "", 1, 10, 10, 0.01))
    con.commit()
    con.close()
    t = time.monotonic()
    with snapshot.partial_scope() as flags:
        out = U.read_usage([("p", tmp_path)], 0, 10_000, budget_s=0.5)
    took = time.monotonic() - t
    assert took < 2.0, took
    assert flags, "what was not priced inside the budget is said in partial"
    assert all(not m["priced"] for m in out["profiles"][0]["models"][1:])
