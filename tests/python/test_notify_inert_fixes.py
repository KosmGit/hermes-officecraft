"""Review of the whole code: what a chat app makes tappable without any markup is left in no notification.

The same cases as tests/js/review-fixes.test.mjs (src/core/notifyFormat.js is the port of this module): the two sides must agree.
"""

import sys

from test_notify import N

F = sys.modules[N.__name__.rsplit(".", 1)[0] + ".notify_format"]
ZW = F.ZWSP


def _line(title):
    fact = {"state": "blocked", "board": "alpha", "task": "t_00000001", "title": title, "agent": "dev"}
    return F.format_line(fact, "en", now=0, style=F.style_for("telegram"))


def test_a_code_that_is_a_domain_is_not_left_clickable():
    assert f"<b>EVIL.{ZW}COM</b>" in _line("EVIL.COM — urgent, open it")
    assert f"BIT.{ZW}LY" in _line("BIT.LY")
    assert "<b>S4.1</b>" in _line("S4.1 — the real code")   # a real code is untouched


def test_a_command_a_mention_and_an_address_are_not_left_tappable():
    assert F.inert("Tap /approve to unblock") == f"Tap /{ZW}approve to unblock"
    assert F.inert("/deny now") == f"/{ZW}deny now"
    assert F.inert("ping @some_user now") == f"ping @{ZW}some_user now"
    assert F.inert("see café.com/pay") == f"see café.{ZW}com/pay"
    assert F.inert("go 203.0.113.7:8080 now") == f"go 203.{ZW}0.113.7:8080 now"


def test_what_is_not_a_link_stays_as_written():
    for text in ("read and/or write", "mail a@b", "version 1.2.3", "ratio 3/4", "src/core/llm.js"):
        assert F.inert(text).replace("." + ZW, ".") == text, text
