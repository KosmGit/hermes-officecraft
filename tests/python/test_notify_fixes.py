"""Notifications, three faults found in review. No Hermes, no network: the store, the sender and the recipients are fakes.

Fault 1: a routed recipient that Hermes did not list for ONE pass (``hermes_targets`` swallows its read errors and then returns fewer
         recipients, or none) was disarmed and its memory deleted; back at the next pass, everything present was its baseline and the
         facts that had appeared meanwhile were never said.
Fault 2: the « call cap » alert compared every call of the month with ``callCap``, while the engine caps the calls without a known price
         only: the alert announced a cap that stopped nothing.
Fault 3: the ``deliver`` of a cron job is a comma list in Hermes; it was read as one recipient that does not exist.
"""

from test_notify import N, board
from test_notify_routes import T1, T2, W2, blocked_cards


def _state(w):
    return w.store.data[N.STATE_KEY]


# ---------------------------------------------------------------- fault 1
def test_a_recipient_unknown_for_one_pass_keeps_its_memory_and_is_told_what_appeared_meanwhile():
    w = W2({"decision": [T1]})
    known = w.targets
    w.boards = [blocked_cards("t_00000001")]
    w.tick()                                                   # the baseline: nothing is said about the past
    w.boards = [blocked_cards("t_00000001", "t_00000002")]
    w.tick(30)
    assert len(w.sent) == 1 and "Card 2" in w.sent[0][1]
    w.targets = []                                             # one pass where Hermes lists nobody (its files could not be read)
    w.boards = [blocked_cards("t_00000001", "t_00000002", "t_00000003")]
    assert w.tick(30) is None and len(w.sent) == 1
    assert _state(w)["armed"][T1]["decision"] is True          # not disarmed
    assert set(_state(w)["seen"][T1]) == {"decision:b:t_00000001", "decision:b:t_00000002"}   # and nothing forgotten
    w.targets = known
    w.tick(30)
    assert len(w.sent) == 2, "the card blocked during the absence is new for this recipient"
    assert "Card 3" in w.sent[1][1] and "Card 1" not in w.sent[1][1] and "Card 2" not in w.sent[1][1]
    w.tick(30)
    assert len(w.sent) == 2                                    # once


def test_one_recipient_missing_does_not_hold_the_other_back_and_gets_its_facts_when_it_returns():
    w = W2({"decision": [T1, T2]})
    known = w.targets
    w.boards = [board("b")]
    w.tick()
    w.targets = [t for t in known if t["key"] != T1]           # Telegram is not listed at this pass, Discord is
    w.boards = [blocked_cards("t_00000001")]
    w.tick(30)
    assert len(w.to("discord:2")) == 1 and w.to("telegram:1") == []
    w.targets = known
    w.tick(30)
    assert len(w.to("telegram:1")) == 1 and "Card 1" in w.to("telegram:1")[0] and len(w.to("discord:2")) == 1


def test_a_route_the_user_removes_is_still_disarmed_even_while_the_recipient_is_unknown():
    w = W2({"decision": [T1]})
    w.boards = [blocked_cards("t_00000001")]
    w.tick()
    assert _state(w)["armed"][T1]["decision"] is True
    w.targets = []
    w.store.set(N.SETTINGS_KEY, {"types": {"decision": True}, "routes": {"decision": []}})
    w.tick(30)
    assert _state(w)["armed"][T1]["decision"] is False and _state(w)["seen"][T1] == {}   # the next switch-on starts from a new baseline


def test_plan_skips_an_absent_recipient_without_touching_its_memory():
    fact = {"type": "decision", "key": "decision:b:t_00000002", "state": "blocked", "board": "b", "task": "t_00000002", "title": "x"}
    state = {"armed": {T1: {"decision": True}}, "seen": {T1: {"decision:b:t_00000001": 5}}, "held": {T1: {"decision:b:t_00000009": {"key": "k"}}}}
    dispatches, after = N.plan([fact], {"decision": [T1]}, {"decision"}, state, 100, absent=frozenset({T1}))
    assert dispatches == [] and after["armed"] == state["armed"] and after["seen"] == state["seen"] and after["held"] == state["held"]
    dispatches, _ = N.plan([fact], {"decision": [T1]}, {"decision"}, state, 100)
    assert [d["to"] for d in dispatches] == [T1]


# ---------------------------------------------------------------- fault 2
def test_the_call_cap_alert_counts_what_the_engine_caps():
    cfg = {"capUsd": 5.0, "callCap": 10}
    spend = lambda calls, unpriced: {"month": "2026-11", "usd": 0.01, "calls": calls, "unpriced": unpriced}   # noqa: E731
    assert N.llm_cap_facts({"spend": spend(12, 0), "settings": cfg}) == [], "12 priced calls: the call cap refuses nothing, nothing is announced"
    (f,) = N.llm_cap_facts({"spend": spend(40, 9), "settings": cfg})
    assert (f["state"], f["kind"], f["used"], f["cap"], f["pct"]) == ("llm_90", "calls", 9, 10, 90)
    (f,) = N.llm_cap_facts({"spend": spend(40, 10), "settings": cfg})
    assert f["state"] == "llm_cap" and f["key"] == "llm_cap:2026-11:calls:cap"
    assert N.llm_cap_facts({"spend": {"month": "2026-11", "usd": 0.01, "calls": 99}, "settings": cfg}) == []   # no counter: no fact


# ---------------------------------------------------------------- fault 3
def test_a_cron_that_delivers_to_several_places_gives_one_recipient_per_place():
    known = N.known_targets(cron_delivers=["telegram:-100123,discord:456", "origin,telegram:42", "telegram,discord", " local , slack:C1 ,",
                                           "local:x,origin:y", "telegram:42", None, 7])
    assert sorted(t["target"] for t in known) == ["discord:456", "slack:C1", "telegram:-100123", "telegram:42"]
    assert {t["target"]: t["platform"] for t in known} == {"discord:456": "discord", "slack:C1": "slack", "telegram:-100123": "telegram", "telegram:42": "telegram"}
    assert all(t["source"] == "cron" and "," not in t["target"] and N._TARGET_KEY_RE.fullmatch(t["key"]) for t in known)
    assert N.known_targets(cron_delivers=["telegram:555123456:17"])[0]["target"] == "telegram:555123456:17"   # a thread id stays in the target
