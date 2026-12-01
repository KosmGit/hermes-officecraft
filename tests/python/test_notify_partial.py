"""Notifications: an unreadable Hermes file costs only what it holds, says so, and never erases a saved route.
No Hermes, no network: the Hermes modules are fakes, the store is a fake, the files are in a temporary folder."""

import json
import logging
import sys
import types

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from test_notify import BASE, N, Store, api_module

DELIVER = {"alpha": "telegram:-100111", "bravo": "discord:222"}
BROKEN = "{not json"


def _key(deliver):
    platform = deliver.split(":")[0]
    return N._key(platform, deliver)


@pytest.fixture
def hermes(tmp_path, monkeypatch):
    """Two profiles, each with a cron job delivering somewhere; fake ``hermes_cli`` / ``gateway`` modules."""
    homes = []
    for name, deliver in DELIVER.items():
        cron = tmp_path / name / "cron"
        cron.mkdir(parents=True)
        (cron / "jobs.json").write_text(json.dumps({"jobs": [{"deliver": deliver}]}), encoding="utf-8")
        homes.append(types.SimpleNamespace(name=name, path=str(tmp_path / name)))
    env = types.SimpleNamespace(homes=homes, root=tmp_path, directory=lambda: {}, config=lambda: (_ for _ in ()).throw(RuntimeError("no config")))
    profiles = types.ModuleType("hermes_cli.profiles")
    profiles.list_profiles = lambda **_: env.homes
    directory = types.ModuleType("gateway.channel_directory")
    directory.load_directory = lambda: env.directory()
    config = types.ModuleType("gateway.config")
    config.load_gateway_config = lambda: env.config()
    for name, mod in (("hermes_cli", types.ModuleType("hermes_cli")), ("hermes_cli.profiles", profiles), ("gateway", types.ModuleType("gateway")),
                      ("gateway.channel_directory", directory), ("gateway.config", config)):
        monkeypatch.setitem(sys.modules, name, mod)
    env.break_file = lambda name: (tmp_path / name / "cron" / "jobs.json").write_text(BROKEN, encoding="utf-8")
    env.repair_file = lambda name: (tmp_path / name / "cron" / "jobs.json").write_text(json.dumps({"jobs": [{"deliver": DELIVER[name]}]}), encoding="utf-8")
    N._warned.clear()
    return env


def keys(targets):
    return sorted(t["key"] for t in targets)


# ---------------------------------------------------------------- point 1: a broken file costs only its own profile
@pytest.mark.parametrize("reverse", [False, True])
def test_a_broken_cron_file_costs_only_the_recipients_of_its_own_profile(hermes, caplog, reverse):
    hermes.break_file("alpha")
    if reverse:
        hermes.homes.reverse()
    with caplog.at_level(logging.WARNING, logger=N.log.name):
        found = N.hermes_targets()
    assert keys(found) == [_key(DELIVER["bravo"])], "the readable profile keeps its recipient, whatever the listing order"
    assert getattr(found, "partial", None) is True
    assert any(r.levelno == logging.WARNING for r in caplog.records), "a partial read is logged at warning level"


def test_a_complete_read_is_not_flagged_and_stays_quiet(hermes, caplog):
    hermes.config = lambda: types.SimpleNamespace(get_connected_platforms=lambda: [], get_home_channel=lambda p: None)
    with caplog.at_level(logging.WARNING, logger=N.log.name):
        found = N.hermes_targets()
    assert keys(found) == sorted(_key(d) for d in DELIVER.values())
    assert getattr(found, "partial", None) is False
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING]


@pytest.mark.parametrize("which", ["directory", "config", "profiles"])
def test_the_other_readers_are_independent_and_flag_the_partial_read(hermes, which):
    hermes.config = lambda: types.SimpleNamespace(get_connected_platforms=lambda: [], get_home_channel=lambda p: None)
    if which == "directory":
        hermes.directory = lambda: (_ for _ in ()).throw(RuntimeError("boom"))
    elif which == "config":
        hermes.config = lambda: (_ for _ in ()).throw(RuntimeError("boom"))
    else:
        hermes.homes = None   # list_profiles hands back something unusable
    found = N.hermes_targets()
    assert found.partial is True
    if which != "profiles":
        assert keys(found) == sorted(_key(d) for d in DELIVER.values()), "the cron destinations are still read when another source fails"


# ---------------------------------------------------------------- point 2: a saved route is never dropped by a degraded read
T1 = _key(DELIVER["alpha"])
T2 = _key(DELIVER["bravo"])


def test_settings_payload_serves_a_route_whose_recipient_is_missing_and_says_so():
    store = Store()
    store.set(N.SETTINGS_KEY, {"types": {"decision": True}, "routes": {"decision": [T1, T2]}, "quiet": N.default_quiet(), "lang": "en"})
    known = N._Targets([{"key": T2, "platform": "discord", "label": "x", "source": "cron", "target": "discord:222"}]); known.partial = True
    payload = N.settings_payload(store, known)
    assert payload["settings"]["routes"]["decision"] == [T1, T2], "the saved route is served whole"
    assert payload["missing"] == [T1] and payload["partial"] is True
    assert [t["key"] for t in payload["targets"]] == [T2]


def test_a_post_that_names_a_saved_route_keeps_it_even_when_its_recipient_is_missing():
    store = Store()
    store.set(N.SETTINGS_KEY, {"types": {"decision": True}, "routes": {"decision": [T1, T2]}, "quiet": N.default_quiet(), "lang": "en"})
    known = [{"key": T2, "platform": "discord", "label": "x", "source": "cron", "target": "discord:222"}]
    body = N.NotifyIn.model_validate({"types": {"decision": True}, "routes": {"decision": [T1, T2]}, "lang": "en"})
    ok, out = N.apply_settings(body, known, store)
    assert ok and store.data[N.SETTINGS_KEY]["routes"]["decision"] == [T1, T2]
    # a recipient that was never saved and is not listed is still refused
    new = N.NotifyIn.model_validate({"types": {"decision": True}, "routes": {"silent": [T1]}, "lang": "en"})
    assert N.apply_settings(new, known, store) == (False, {"ok": False, "reason": "unknown_target"})


# ---------------------------------------------------------------- point 3: end to end
def test_broken_file_then_get_then_quiet_hours_toggle_then_repair_keeps_the_original_routes(hermes, monkeypatch):
    store = Store()
    monkeypatch.setattr(N, "_state_store", lambda: store)
    app = FastAPI()
    app.include_router(api_module.router, prefix=BASE)
    client = TestClient(app)
    hermes.config = lambda: types.SimpleNamespace(get_connected_platforms=lambda: [], get_home_channel=lambda p: None)
    types_on = {"decision": True, "cron": True}
    saved = {"decision": [T1, T2], "cron": [T2]}
    first = client.post(f"{BASE}/notify", json={"types": types_on, "routes": saved, "lang": "en"})
    assert first.status_code == 200, first.text

    hermes.break_file("alpha")                                         # alpha's recipient (T1) becomes unreadable
    got = client.get(f"{BASE}/notify").json()
    assert got["partial"] is True and got["missing"] == [T1]
    assert got["settings"]["routes"]["decision"] == [T1, T2], "the page is served the saved routes, not a filtered list"

    # what the page posts for a quiet-hours toggle: only what it touches
    toggled = client.post(f"{BASE}/notify", json={"types": types_on, "quiet": {"enabled": True, "from": "22:00", "to": "07:00", "urgent": []}, "lang": "en"})
    assert toggled.status_code == 200
    # and what an older page would post: every route, as served
    older = client.post(f"{BASE}/notify", json={"types": types_on, "routes": {t: got["settings"]["routes"][t] for t in N.TYPES}, "lang": "en"})
    assert older.status_code == 200

    hermes.repair_file("alpha")
    after = client.get(f"{BASE}/notify").json()
    assert after["partial"] is False and after["missing"] == []
    assert after["settings"]["routes"]["decision"] == [T1, T2] and after["settings"]["routes"]["cron"] == [T2]
    assert after["settings"]["quiet"]["enabled"] is True
    assert store.data[N.SETTINGS_KEY]["routes"]["decision"] == [T1, T2]


def test_the_same_unreadable_file_is_warned_about_once_not_every_pass(hermes, caplog):
    hermes.break_file("alpha")
    with caplog.at_level(logging.DEBUG, logger=N.log.name):
        for _ in range(5):
            N.hermes_targets()
    assert len([r for r in caplog.records if r.levelno == logging.WARNING and "cron" in r.getMessage()]) == 1
