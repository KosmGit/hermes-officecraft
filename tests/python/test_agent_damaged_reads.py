"""A damaged line or a missing file costs only its own part (agent half): one test per behaviour.
Everything lives in ``tmp_path`` with invented names; Hermes is stubbed."""

import importlib.util
import json
import logging
import os
import sqlite3
import sys
import threading
import time
import types
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from hermes_officecraft import audit, notify, orders, replay, snapshot, usage  # noqa: E402


def _boards(monkeypatch, boards):
    kb = types.ModuleType("hermes_cli.kanban_db_boards")
    kb.list_boards = lambda include_archived=False: boards
    monkeypatch.setitem(sys.modules, "hermes_cli", types.ModuleType("hermes_cli"))
    monkeypatch.setitem(sys.modules, "hermes_cli.kanban_db_boards", kb)


def _tasks_db(path, created, rows=1, with_created=True):
    con = sqlite3.connect(path)
    con.execute("CREATE TABLE tasks (id TEXT, title TEXT, status TEXT" + (", created_at" if with_created else "") + ")")
    for i in range(rows):
        if with_created:
            con.execute("INSERT INTO tasks VALUES (?,?,?,?)", (f"t_0000000{i}", "card", "ready", created))
        else:
            con.execute("INSERT INTO tasks VALUES (?,?,?)", (f"t_0000000{i}", "card", "ready"))
    con.commit()
    con.close()
    return path


# 1. one board whose row raises something other than sqlite3.Error
def test_one_damaged_board_does_not_empty_the_others(tmp_path, monkeypatch):
    good = _tasks_db(tmp_path / "good.db", 1764000000)
    bad = _tasks_db(tmp_path / "bad.db", 1e999)   # SQLite stores Inf: int(inf) raises OverflowError
    _boards(monkeypatch, [{"slug": "alpha", "db_path": str(good)}, {"slug": "beta", "db_path": str(bad)}])
    with snapshot.partial_scope() as flags:
        out = snapshot.hermes_boards(history=False)
    assert [b["slug"] for b in out] == ["alpha"]
    assert {"source": "kanban:beta", "reason": "unreadable"} in flags


# 2. a tasks table without created_at
def test_board_without_created_at_column_is_read(tmp_path):
    db = _tasks_db(tmp_path / "k.db", None, with_created=False)
    with snapshot.partial_scope() as flags:
        board = snapshot.read_board(db, "alpha", history=False)
    assert [t["id"] for t in board["tasks"]] == ["t_00000000"]
    assert flags == []


# 3. the implicit default board without a database
def test_default_board_without_database_is_not_a_partial_read(tmp_path, monkeypatch):
    _boards(monkeypatch, [{"slug": "default", "db_path": str(tmp_path / "kanban.db")}])
    with snapshot.partial_scope() as flags:
        assert snapshot.hermes_boards(history=False) == []
    assert flags == []
    with snapshot.partial_scope() as flags:   # another board whose file vanished is still said
        snapshot.read_board(tmp_path / "gone.db", "alpha", history=False)
    assert flags == [{"source": "kanban:alpha", "reason": "missing"}]


# 4. where Hermes keeps the internal listing sources
def test_listing_sources_new_module_then_old_then_fallback(monkeypatch):
    new = types.ModuleType("persistence.conversation.sessions")
    new.INTERNAL_LISTING_SOURCES = ("Kanban", "newsrc")
    old = types.ModuleType("hermes_state_sessions")
    old.INTERNAL_LISTING_SOURCES = ("oldsrc",)
    for name in ("persistence", "persistence.conversation", "persistence.conversation.sessions", "hermes_state_sessions"):
        monkeypatch.setitem(sys.modules, name, None)   # absent
    assert snapshot.listing_sources() == frozenset(snapshot.INTERNAL_LISTING_FALLBACK)
    monkeypatch.setitem(sys.modules, "hermes_state_sessions", old)
    assert snapshot.listing_sources() == frozenset({"oldsrc"})
    monkeypatch.setitem(sys.modules, "persistence", types.ModuleType("persistence"))
    monkeypatch.setitem(sys.modules, "persistence.conversation", types.ModuleType("persistence.conversation"))
    monkeypatch.setitem(sys.modules, "persistence.conversation.sessions", new)
    assert snapshot.listing_sources() == frozenset({"kanban", "newsrc"})


# 5. values of the wrong type in the state files
def test_gateway_and_cron_values_are_typed(tmp_path):
    home = tmp_path / "home"
    (home / "cron").mkdir(parents=True)
    (home / "cron" / "jobs.json").write_text(json.dumps({"jobs": [
        {"id": "j1", "name": "n", "enabled": {"x": 1}, "last_status": {"y": 2}, "failure_streak": "many"},
        {"id": "j2", "name": "n", "enabled": True, "last_status": "ok", "failure_streak": 3},
        {"id": "j3", "name": "n", "enabled": "yes", "last_status": 7, "failure_streak": True}]}))
    (home / "gateway_state.json").write_text('{"gateway_state":"running","active_agents":{"a":1},"updated_at":"2026-12-01T10:00:00+01:00"}')
    ops = snapshot.read_ops([("alpha", home)], home)
    assert ops["gateway"]["activeAgents"] is None
    j1, j2, j3 = ops["crons"]
    assert (j1["enabled"], j1["last_status"], j1["failure_streak"]) == (None, None, None)
    assert (j2["enabled"], j2["last_status"], j2["failure_streak"]) == (True, "ok", 3)
    assert (j3["enabled"], j3["last_status"], j3["failure_streak"]) == (None, None, None)
    (home / "gateway_state.json").write_text('{"gateway_state":"running","active_agents":2}')
    assert snapshot.read_gateway(home / "gateway_state.json")["activeAgents"] == 2


# 6. a hook Hermes refuses is said, and does not cost the others
def test_register_says_a_refused_hook(monkeypatch, caplog):
    spec = importlib.util.spec_from_file_location("oc_root_bkm", ROOT / "__init__.py")
    root = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(root)
    done = []

    class Ctx:
        def register_hook(self, name, fn):
            if name == "pre_approval_request":
                raise ValueError("unknown hook")
            done.append(name)

        def register_auxiliary_task(self, *a, **k):
            raise AttributeError("older Hermes")

    root._notifier = lambda: types.SimpleNamespace(on_tick=1, on_approval=2, on_approval_done=3)
    with caplog.at_level(logging.WARNING):
        root.register(Ctx())
    assert done == ["on_kanban_dispatch_tick", "post_approval_response"]
    assert any("pre_approval_request" in r.getMessage() and "ValueError" in r.getMessage() for r in caplog.records)


# 7. the replay guard
def _stub_orders(monkeypatch, tmp_path, executed, delay=0.0):
    monkeypatch.setattr(audit, "data_dir", lambda: tmp_path)
    orders.reset()

    def execute(order):
        executed.append(order.id)
        time.sleep(delay)
        return "done", None, "blocked", {"status": "ready", "comments": 0}

    monkeypatch.setattr(orders, "_execute", execute)


def _order(task="t_0000abcd"):
    return orders.OrderIn(id=str(uuid.uuid4()), verb="unblock", board="alpha", task=task)


def test_id_out_of_the_table_is_found_in_the_journal(tmp_path, monkeypatch):
    executed: list = []
    _stub_orders(monkeypatch, tmp_path, executed)
    monkeypatch.setattr(orders, "REMEMBERED", 3)
    first = _order()
    assert orders.run_order(first)[0] == 200
    for _ in range(5):
        orders.run_order(_order("t_0000abce"))
    executed.clear()
    status, body = orders.run_order(first)
    assert (status, body.get("replayed"), executed) == (200, True, [])
    orders.reset()   # a restart: the table is filled from the journal again, the older ids stay in it
    status, body = orders.run_order(first)
    assert (body.get("replayed"), executed) == (True, [])


def test_twin_of_an_order_in_progress_is_not_busy(tmp_path, monkeypatch):
    executed: list = []
    _stub_orders(monkeypatch, tmp_path, executed, delay=0.4)
    one, other = _order(), _order("t_0000abce")
    res: dict = {}
    t = threading.Thread(target=lambda: res.setdefault("first", orders.run_order(one)))
    t.start()
    deadline = time.time() + 5
    while one.id not in orders._inflight and time.time() < deadline:
        time.sleep(0.01)
    twin = orders.run_order(one)
    busy = orders.run_order(other)
    t.join()
    assert twin[0] == 409 and twin[1]["result"] == "in_progress" and twin[1]["ok"] is False
    assert busy[0] == 409 and busy[1]["result"] == "busy"   # another order is still busy
    assert res["first"][1]["result"] == "done" and executed == [one.id]
    assert orders.run_order(one)[1].get("replayed") is True   # and once finished, the twin gets the answer


# 8. profiles past the bound, silences without a bound
def _usage_home(path):
    path.mkdir()
    con = sqlite3.connect(path / "state.db")
    con.execute("CREATE TABLE sessions (id TEXT, started_at REAL, api_call_count INT, input_tokens INT, output_tokens INT)")
    con.execute("INSERT INTO sessions VALUES ('sess-1', 1000, 3, 100, 50)")
    con.commit()
    con.close()


def test_profiles_past_the_bound_are_flagged(tmp_path, monkeypatch):
    monkeypatch.setattr(usage, "hermes_route_price", lambda m, p: (False, None))
    _usage_home(tmp_path / "h")
    homes = [(f"p{i:02d}", tmp_path / "h") for i in range(usage.MAX_PROFILES + 1)]
    with snapshot.partial_scope() as flags:
        out = usage.read_usage(homes, 0, 10_000)
    assert len(out["profiles"]) == usage.MAX_PROFILES
    assert {"source": "profiles", "reason": "unreadable"} in flags
    with snapshot.partial_scope() as flags:   # at the bound: nothing to say
        usage.read_usage(homes[:usage.MAX_PROFILES], 0, 10_000)
    assert not [f for f in flags if f["source"] == "profiles"]


def _replay_board(path, runs):
    con = sqlite3.connect(path)
    con.executescript("""
    CREATE TABLE tasks (id TEXT, title TEXT);
    CREATE TABLE task_events (id INTEGER PRIMARY KEY, task_id TEXT, run_id INT, kind TEXT, payload TEXT, created_at INT);
    CREATE TABLE task_runs (id INTEGER PRIMARY KEY, task_id TEXT, profile TEXT, started_at INT, ended_at INT, outcome TEXT);""")
    con.execute("INSERT INTO tasks VALUES ('t_1', 'card')")
    con.execute("INSERT INTO task_events (task_id, run_id, kind, payload, created_at) VALUES ('t_1', NULL, 'created', '{}', 1000)")
    for rid, profile, session in runs:
        con.execute("INSERT INTO task_runs VALUES (?, 't_1', ?, 1000, 2000, 'completed')", (rid, profile))
        if session:
            con.execute("INSERT INTO task_events (task_id, run_id, kind, payload, created_at) VALUES ('t_1', ?, 'owner_admitted', ?, 1001)",
                        (rid, json.dumps({"session_id": session})))
    con.commit()
    return con


def test_replay_run_of_a_profile_past_the_bound_is_not_no_store(tmp_path, monkeypatch):
    monkeypatch.setattr(usage, "hermes_route_price", lambda m, p: (False, None))
    _usage_home(tmp_path / "h")
    kb = tmp_path / "kanban.db"
    _replay_board(kb, [(1, "p30", "sess-1")]).close()
    homes = [(f"p{i:02d}", tmp_path / "h") for i in range(31)]
    with snapshot.partial_scope() as flags:
        body = replay.read_replay([("alpha", kb)], homes, 0, 5000, now=5000)
    run = body["boards"][0]["runs"][0]
    assert run["why"] != "no_store"
    assert {"source": "profiles", "reason": "unreadable"} in flags


def test_replay_silences_are_bounded():
    assert "silences" in replay.LIMITS
    n = replay.LIMITS["silences"] + 10
    body = {"boards": [{"facts": [], "runs": [], "silences": [[1, 2, i] for i in range(n)]}], "sessions": [], "crons": [], "orders": []}
    cut = replay._truncate(body)
    assert cut == {"at": replay.LIMITS["silences"]}
    assert len(body["boards"][0]["silences"]) == replay.LIMITS["silences"]


# 9. the sign of life is kept while no recipient is listed
class _Store(dict):
    def get(self, k, d=None):
        return super().get(k, d)

    def set(self, k, v):
        self[k] = v


def test_alive_is_refreshed_while_the_recipient_is_not_listed():
    key = "telegram#0123abcd"
    store = _Store()
    store.set(notify.SETTINGS_KEY, {"types": {"gateway": True}, "routes": {"gateway": [key]}})
    listed = [{"key": key, "platform": "telegram", "target": "telegram:1"}]
    sent: list = []
    now = [36000.0]
    targets = [listed]
    n = notify.Notifier(store=store, send=lambda t, m: (sent.append(m), {"success": True})[1], read=lambda: ([], {}),
                        targets=lambda: list(targets[0]), clock=lambda: now[0], gateway_pid=os.getpid, threaded=False,
                        extras=lambda b, e: {})
    n.tick()
    targets[0] = []   # the recipient directory unreadable for an hour
    for _ in range(180):
        now[0] += 20
        n.tick()
    assert store.get(notify.STATE_KEY)["alive"] == int(now[0])
