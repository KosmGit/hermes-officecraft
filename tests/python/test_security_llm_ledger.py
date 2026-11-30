"""The month's ledger of the LLM functions when the store cannot be READ. A FAKE client only: no test reaches a model.

Hole: ``Engine.spend()`` turned any read error into an empty month. The cap check then let a capped call through, and the empty month was
      written back (before the call, and after it with the call added): ONE failed read reset the month's spending. Rule: a ledger that
      cannot be read refuses the call (``unavailable``, like a ledger that cannot be written), nothing derived from a failed read is ever
      written, and a call already made is counted at the next good read. The views (``GET /llm``) still answer.
Also: a milestone dated at the edge of the calendar (year 1 at +10:00) raised ``OverflowError`` out of the route.
"""

import pytest

from test_llm import BASE, DECOR, GOOD, L, world  # noqa: F401  (the ``world`` fixture of test_llm)
from test_notify import N


def seed(w, usd=0.05, calls=5):
    w.switch(decor=True, capUsd=1)
    w.llm.reply = DECOR
    w.store.data[L.SPEND_KEY] = {**L.empty_spend(w.clock()), "usd": usd, "calls": calls}


def fail_read(w, nth, times=1):
    """The store raises on the ``nth`` read of the ledger from now on (``times`` reads in a row), and answers again afterwards."""
    real, seen = type(w.store).get, [0]

    def get(key, default=None):
        if key == L.SPEND_KEY:
            seen[0] += 1
            if nth <= seen[0] < nth + times:
                raise OSError(24, "Too many open files")
        return real(w.store, key, default)

    w.store.get = get
    return seen


def decor(w, style="blue"):
    return w.post("decor", style=style)


@pytest.mark.parametrize("nth", [1, 2, 3, 4])
def test_one_failed_read_of_the_ledger_never_resets_the_month(world, nth):
    seed(world)
    seen = fail_read(world, nth)
    r = decor(world)
    out = r.json()
    assert r.status_code == 200 and seen[0] >= nth, "the failing read was reached"
    stored = world.store.data[L.SPEND_KEY]
    assert stored["usd"] >= 0.05 and stored["calls"] >= 5, "what the month already spent is still written"
    ledger = world.engine._ledger()
    assert ledger["calls"] == 5 + len(world.llm.calls) and ledger["usd"] == pytest.approx(0.05 + 0.0004 * len(world.llm.calls)), "every call made is counted"
    if not world.llm.calls:
        assert (out["result"], out["reason"]) == ("refused", "unavailable")
    # the next call, the store answering again: the ledger on disk holds everything
    assert decor(world, "green").json()["result"] == "done"
    assert world.store.data[L.SPEND_KEY]["calls"] == 5 + len(world.llm.calls) and world.engine._owed == []


def test_a_capped_call_is_not_let_through_by_a_failed_read(world):
    seed(world, usd=1.0, calls=40)                               # the dollar cap of the month is reached
    assert (decor(world).json()["reason"], world.llm.calls) == ("cap_reached", [])
    fail_read(world, 1)
    out = decor(world, "green").json()
    assert (out["result"], out["reason"]) == ("refused", "unavailable") and world.llm.calls == []
    assert world.store.data[L.SPEND_KEY]["usd"] == 1.0 and world.store.data[L.SPEND_KEY]["calls"] == 40


def test_a_store_that_stays_unreadable_refuses_every_call_and_writes_nothing(world):
    seed(world)
    before = dict(world.store.data[L.SPEND_KEY])
    fail_read(world, 1, times=10 ** 6)
    for style in ("blue", "green"):
        out = decor(world, style).json()
        assert (out["result"], out["reason"]) == ("refused", "unavailable")
    assert world.llm.calls == [] and world.store.data[L.SPEND_KEY] == before


def test_get_llm_still_answers_while_the_ledger_cannot_be_read(world):
    seed(world)
    before = dict(world.store.data[L.SPEND_KEY])
    fail_read(world, 1, times=10 ** 6)
    body = world.client.get(f"{BASE}/llm").json()
    assert body["ok"] is True and body["spend"]["month"] == L.empty_spend(world.clock())["month"]
    assert world.store.data[L.SPEND_KEY] == before               # a view writes nothing


def test_priced_calls_past_the_call_cap_are_neither_refused_nor_announced(world):
    """The alert and the guard read the same counter: the fake prices every call, so ``unpriced`` stays at 0 and ``callCap`` holds nothing."""
    world.switch(decor=True, capUsd=5, callCap=3)
    world.llm.reply = DECOR
    for i in range(5):
        assert decor(world, f"style {i}").json()["result"] == "done"
    spend = world.engine.spend()
    assert (spend["calls"], spend["unpriced"]) == (5, 0)
    assert N.llm_cap_facts({"spend": spend, "settings": world.engine.settings()}) == []


@pytest.mark.parametrize("at", ["0001-01-01T00:00:00+10:00", "9999-12-31T23:59:59-10:00"])
def test_art_drops_a_date_its_offset_pushes_out_of_the_calendar(world, at):
    world.switch(art=True)
    world.llm.reply = GOOD["art"]
    r = world.post("art", milestones=[{"kind": "century", "tier": "gold", "board": "main", "cards": 100, "at": at}])
    assert r.status_code == 200 and (r.json()["result"], r.json()["reason"]) == ("refused", "nothing_to_send") and world.llm.calls == []
    assert world.post("art").json()["result"] == "done"          # the lane is free and a real milestone still goes out
