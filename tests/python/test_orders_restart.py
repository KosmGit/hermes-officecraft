"""The replay guard right after a restart, and a journal with a damaged line. FAKE kanban, a journal in ``tmp_path``.

Fault 1: ``_load_journal`` said « loaded » before the replay table was filled: a request that arrived while the journal was being read
         found an empty table and ran an order the journal already held (a second identical comment).
Fault 2: a journal line whose ``ts`` is ``Infinity`` or ``NaN`` (``json.loads`` reads them) raised in ``audit.clean`` and made every read
         of the journal fail: ``GET /orders``, the replay window, and the load above (so no replay guard after a restart).
"""

import math
import threading

from test_orders import BASE, _m, journal, order, world  # noqa: F401  (``world`` is the fixture)

OID = "11111111-1111-4111-8111-111111111111"


def _comments(world):
    return world.fake.rows("sandbox", "SELECT COUNT(*) FROM task_comments WHERE task_id = 't_00000002'")[0][0]


def test_an_order_replayed_while_the_journal_is_being_read_after_a_restart_does_nothing_twice(world, monkeypatch):
    orders, audit = _m("orders"), _m("audit")
    assert order(world, "comment", "t_00000002", text="once", oid=OID).json()["result"] == "done"
    orders.reset()                                               # a restart: the table is empty, the journal holds the order
    real, reading, go = audit.read_tail, threading.Event(), threading.Event()

    def slow(*args, **kw):
        reading.set()                                            # the journal read is in progress...
        go.wait(5)
        return real(*args, **kw)

    monkeypatch.setattr(audit, "read_tail", slow)
    answers = {}
    first = threading.Thread(target=lambda: answers.update(first=order(world, "unblock", "t_00000005").json()))
    first.start()
    assert reading.wait(5)
    twin = threading.Thread(target=lambda: answers.update(twin=order(world, "comment", "t_00000002", text="once", oid=OID).json()))
    twin.start()                                                 # ...when the SAME order comes again
    twin.join(0.3)
    go.set()
    first.join(5)
    twin.join(5)
    assert answers["twin"]["result"] == "done" and answers["twin"].get("replayed") is True
    assert _comments(world) == 1 and len([e for e in journal(world) if e["id"] == OID]) == 1


def test_the_journal_is_read_once_even_when_requests_arrive_together(world, monkeypatch):
    orders, audit = _m("orders"), _m("audit")
    real, reads = audit.read_tail, []
    monkeypatch.setattr(audit, "read_tail", lambda *a, **kw: (reads.append(1), real(*a, **kw))[1])
    threads = [threading.Thread(target=orders._load_journal) for _ in range(8)]
    [t.start() for t in threads]
    [t.join(5) for t in threads]
    assert len(reads) == 1 and orders._journal_loaded is True


def test_a_time_that_is_not_finite_is_not_kept_by_the_whitelist():
    audit = _m("audit")
    for bad in (math.inf, -math.inf, math.nan, True, "12"):
        assert "ts" not in audit.clean({"id": "i", "ts": bad}), bad
    assert audit.clean({"id": "i", "ts": 12.9})["ts"] == 12 and audit.clean({"id": "i", "ts": 10 ** 400})["ts"] == 10 ** 400


def test_a_line_with_a_time_that_is_not_finite_does_not_disable_the_journal(world):
    orders, audit = _m("orders"), _m("audit")
    assert order(world, "comment", "t_00000002", text="once", oid=OID).json()["result"] == "done"
    with open(world.audit_dir / "audit.jsonl", "a", encoding="utf-8") as handle:
        handle.write('{"ts": Infinity, "id": "bad-1", "verb": "comment", "result": "done"}\n')
        handle.write('{"ts": NaN, "id": "bad-2", "verb": "comment", "result": "done"}\n')
        handle.write('{"ts": -1e999, "id": "bad-3", "verb": "comment", "result": "done"}\n')
    served = world.get(f"{BASE}/orders?limit=10").json()
    assert served["ok"] is True and OID in [e["id"] for e in served["entries"]]
    assert all("ts" not in e for e in served["entries"] if e["id"].startswith("bad-"))
    assert [e["id"] for e in audit.read_range(0, 2 ** 40, world.audit_dir)] == [OID]   # a line without a time is in no window
    orders.reset()                                               # a restart: the replay guard is fed by the same journal
    again = order(world, "comment", "t_00000002", text="once", oid=OID).json()
    assert again.get("replayed") is True and _comments(world) == 1


def test_a_line_the_whitelist_cannot_read_is_skipped_by_both_readers(world, monkeypatch):
    """Defence in depth: whatever makes ``clean`` raise on one line, the other lines are still served."""
    audit = _m("audit")
    assert order(world, "comment", "t_00000002", text="once", oid=OID).json()["result"] == "done"
    with open(world.audit_dir / "audit.jsonl", "a", encoding="utf-8") as handle:
        handle.write('{"ts": 5, "id": "trap", "verb": "comment", "result": "done"}\n')
    real = audit.clean

    def clean(entry):
        if entry.get("id") == "trap":
            raise OverflowError("cannot convert float infinity to integer")
        return real(entry)

    monkeypatch.setattr(audit, "clean", clean)
    assert [e["id"] for e in audit.read_tail(10, world.audit_dir)] == [OID]
    assert [e["id"] for e in audit.read_range(0, 2 ** 40, world.audit_dir)] == [OID]
