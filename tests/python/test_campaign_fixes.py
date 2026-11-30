"""The campaign, agent half: two faults found in review. FAKE kanban (``test_campaign.FakeKanban``).

Fault 1: the body of ``POST /campaign`` was bounded at a flat 256 KiB, below what ``CampaignIn`` itself accepts (40 cards of 8 000
         characters): a valid campaign was refused 413. The bound is now computed from the limits of the fields.
Fault 2: the cards of a campaign were selected on the prefix of their key alone, and any agent can give a card of its own a key under
         that prefix: ``cancel_campaign`` archived that card, or was refused as ``launched`` because of its status. Only the cards
         Officecraft wrote are the campaign (the rule ``is_guard_row`` already applies to the guards).
"""

import json

from test_campaign import BASE, _m, body, card, guard, make, order, post, uid, world  # noqa: F401  (pytest fixture)

EMOJI = "\U0001F600"   # one character, 4 bytes in UTF-8, 12 bytes when JSON escapes it (``json.dumps`` by default)


def raw_post(world, raw):
    return world.post(f"{BASE}/campaign", content=raw, headers={"content-type": "application/json"})


# ------------------------------------------------------------------ fault 1
def test_forty_cards_with_full_instructions_are_created(world):
    cards = [guard("g0")] + [card(f"c{i}", parents=["g0"], body="x" * 8000) for i in range(40)]
    payload = body(phases=[{"name": "A"}], cards=cards)
    assert len(json.dumps(payload)) > 256 * 1024                 # what the flat bound refused
    r = post(world, payload)
    assert r.status_code == 200 and r.json()["result"] == "done" and r.json()["created"] == 41


def test_forty_cards_of_the_widest_characters_are_created_however_the_client_escapes_them(world):
    campaign = _m("campaign")
    for escaped in (False, True):
        cards = [guard("g0")] + [card(f"c{i}", parents=["g0"], body=EMOJI * 8000, title=EMOJI * 120) for i in range(40)]
        raw = json.dumps(body(goal=EMOJI * 120, phases=[{"name": EMOJI * 60}], cards=cards), ensure_ascii=escaped).encode()
        assert len(raw) > (3_800_000 if escaped else 1_280_000) and len(raw) <= campaign.MAX_BODY_BYTES
        r = raw_post(world, raw)
        assert r.status_code == 200 and r.json()["result"] == "done", (escaped, r.status_code)
        (stored,) = world.fake.rows("sandbox", "SELECT body FROM tasks WHERE id = ?", r.json()["cards"][0]["task"])
        assert stored["body"] == EMOJI * 8000                    # written whole


def test_no_body_the_model_accepts_is_over_the_size_bound(world):
    """The widest request ``CampaignIn`` validates: every list full, every text at its limit in the widest characters, escaped."""
    campaign = _m("campaign")
    refs = [f"{i:02d}" + "r" * 14 for i in range(campaign.MAX_CARDS)]
    cards = [{"ref": ref, "kind": "card", "phase": 7, "title": EMOJI * campaign.MAX_TITLE, "assignee": "a" * 64, "model": EMOJI * 200, "provider": EMOJI * 200,
              "body": EMOJI * campaign.MAX_BODY, "parents": refs, "workspace": "scratch", "maxRuntime": campaign.MAX_RUNTIME} for ref in refs]
    widest = {"id": uid(), "newBoard": {"slug": "s" * 128, "name": EMOJI * campaign.MAX_NAME}, "goal": EMOJI * campaign.MAX_GOAL,
              "phases": [{"name": EMOJI * campaign.MAX_NAME}] * campaign.MAX_PHASES, "cards": cards}
    raw = json.dumps(widest, indent=1).encode()
    campaign.CampaignIn.model_validate_json(raw)                  # the model accepts it
    assert len(raw) <= campaign.MAX_BODY_BYTES, (len(raw), campaign.MAX_BODY_BYTES)
    r = raw_post(world, raw)
    assert r.status_code == 200 and r.json()["result"] == "refused"   # judged as a graph (too many cards), never refused for its size
    assert campaign.MAX_BODY_BYTES < 2 * len(raw), "the bound follows the model: it is not an open door"


def test_a_body_beyond_the_bound_is_still_413(world):
    limit = _m("campaign").MAX_BODY_BYTES
    assert raw_post(world, b'{"x":"' + b"a" * limit + b'"}').status_code == 413
    assert world.fake.by_status("sandbox") == {}


# ------------------------------------------------------------------ fault 2
def _plant(world, cid, status, tid="t_deadbeef"):
    """A card of a bot (``created_by`` = its profile, as Hermes' tool writes it) that took a key under the campaign's prefix."""
    world.fake.exec("sandbox", "INSERT INTO tasks (id, title, status, created_by, idempotency_key, assignee) VALUES (?, 'agent card', ?, 'alpha', ?, 'alpha')",
                    tid, status, f"oc-camp:{cid}:zz")
    return tid


def _status(world, tid):
    return world.fake.rows("sandbox", "SELECT status FROM tasks WHERE id = ?", tid)[0]["status"]


def test_cancel_never_archives_a_card_of_someone_else_under_the_campaign_prefix(world):
    cid = uid()
    ref = make(world, cid=cid)
    foreign = _plant(world, cid, "blocked")
    out = order(world, "cancel_campaign", "sandbox", ref["g0"]).json()
    assert out["result"] == "done" and out["after"] == {"status": "archived", "archived": 7, "ready": 0, "running": 0}
    assert _status(world, foreign) == "blocked"                  # not ours: untouched


def test_a_running_card_of_someone_else_under_the_prefix_does_not_block_the_cancel(world):
    cid = uid()
    ref = make(world, cid=cid)
    foreign = _plant(world, cid, "running")
    out = order(world, "cancel_campaign", "sandbox", ref["g0"]).json()
    assert out["result"] == "done" and out["after"]["archived"] == 7, out
    assert _status(world, foreign) == "running"


def test_live_counts_only_the_cards_officecraft_wrote_in_the_size_of_a_campaign(world):
    cid = uid()
    ref = make(world, cid=cid)
    _plant(world, cid, "todo")
    tasks = {t["id"]: t for t in _m("snapshot").read_board(world.fake.path("sandbox"), "sandbox")["tasks"]}
    assert tasks[ref["g0"]]["campaignSize"] == 7


def test_a_card_of_someone_else_holding_a_key_of_the_id_still_stops_the_creation_and_is_left_alone(world):
    """The creation keeps looking at EVERY card under the prefix: Hermes' ``create_task`` would hand back the id of the foreign card for
    the same key, and the readback would then archive it with the rest."""
    cid = uid()
    world.fake.exec("sandbox", "INSERT INTO tasks (id, title, status, created_by, idempotency_key, assignee) VALUES ('t_deadbeef', 'agent card', 'todo', 'alpha', ?, 'alpha')",
                    f"oc-camp:{cid}:a1")
    out = post(world, body(cid=cid)).json()
    assert out["result"] == "refused" and out["reason"] == "already_created"
    assert world.fake.by_status("sandbox") == {"todo": 1} and _status(world, "t_deadbeef") == "todo"
