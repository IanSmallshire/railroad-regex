"""experiments/railroad: build a regex from a railroad diagram without writing regex."""

import re
from pathlib import Path

import pytest
from playwright.sync_api import expect

PAGE = (Path(__file__).resolve().parents[2] / "experiments" / "railroad" / "index.html").as_uri()


@pytest.fixture
def rr(page):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(PAGE)
    page.evaluate("localStorage.clear()")
    page.reload()
    page.wait_for_selector("body[data-ready=true]")
    yield page
    assert errors == []


def call(page, expr, *args):
    return page.evaluate(f"args => {expr}", list(args))


def regex(page):
    return page.get_by_test_id("rr-regex").inner_text()


# --- model --------------------------------------------------------------------------------------

def test_the_example_pattern(rr):
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"
    assert rr.get_by_test_id("rr-sentence").inner_text() == (
        'The whole value is "loc", then "-", then one of "abc" or "def", then "-", then 4 lowercase letters.')


@pytest.mark.parametrize("lo, hi, q", [(1, 1, ""), (0, 1, "?"), (0, None, "*"), (1, None, "+"), (3, None, "{3,}"),
                                      (4, 4, "{4}"), (2, 5, "{2,5}")])
def test_quantifiers(rr, lo, hi, q):
    assert call(rr, "RR.quantifier(args[0], args[1])", lo, hi) == q


@pytest.mark.parametrize("node, expected", [
    ({"type": "text", "text": "a.b(c)", "min": 1, "max": 1}, r"a\.b\(c\)"),
    ({"type": "text", "text": "ab", "min": 0, "max": 1}, "(?:ab)?"),
    ({"type": "text", "text": "a", "min": 2, "max": 2}, "a{2}"),
    ({"type": "chars", "lower": True, "upper": False, "digits": True, "extra": "-_]", "min": 1, "max": None}, r"[a-z0-9\-_\]]+"),
    ({"type": "chars", "lower": False, "upper": False, "digits": False, "extra": ".", "min": 1, "max": 1}, r"\."),
    ({"type": "any", "min": 1, "max": 3}, ".{1,3}"),
    ({"type": "choice", "min": 1, "max": 1, "options": [[{"type": "text", "text": "x", "min": 1, "max": 1}], []]}, "x?"),
    ({"type": "choice", "min": 1, "max": 1, "options": [[{"type": "text", "text": "ab", "min": 1, "max": 1}], []]}, "(?:ab)?"),
])
def test_piece_regex(rr, node, expected):
    assert call(rr, "RR.nodeRegex(args[0])", node) == expected


def test_examples_always_match(rr):
    for name in call(rr, "Object.keys(RR.presets)"):
        pattern = call(rr, "RR.presets[args[0]]()", name)
        source = call(rr, "RR.toRegex(Object.assign(args[0], {name: ''}))", pattern)
        examples = call(rr, "RR.examples(args[0], 30, RR.seeded(7))", pattern)
        if pattern["items"]:
            assert examples
        for e in examples:
            assert re.fullmatch(source.strip("^$"), e), (name, source, e)


def test_capture_name(rr):
    rr.get_by_test_id("rr-name").fill("location_name")
    assert regex(rr) == "^(?<location_name>loc-(?:abc|def)-[a-z]{4})$"
    rr.get_by_test_id("rr-whole").uncheck()
    assert regex(rr) == "(?<location_name>loc-(?:abc|def)-[a-z]{4})"


# --- building in the diagram ---------------------------------------------------------------------

def start_empty(rr):
    rr.get_by_test_id("rr-preset").select_option("Empty")
    assert regex(rr) == "^$"


def add_at(rr, plus_index, kind):
    rr.get_by_test_id("rr-plus").nth(plus_index).click()
    rr.get_by_test_id(f"rr-insert-{kind}").click()


def test_build_the_example_by_clicking(rr):
    start_empty(rr)
    add_at(rr, 0, "text")
    rr.get_by_test_id("rr-text").fill("loc-")
    rr.keyboard.press("Escape")
    add_at(rr, -1, "choice")                         # the last + is the end of the track
    rr.get_by_test_id("rr-text").fill("abc")         # the new choice starts with its first option open
    rr.get_by_test_id("rr-node").filter(has_text="empty").click()
    rr.get_by_test_id("rr-text").fill("def")
    rr.keyboard.press("Escape")
    add_at(rr, -1, "text")
    rr.get_by_test_id("rr-text").fill("-")
    rr.keyboard.press("Escape")
    add_at(rr, -1, "chars")
    rr.get_by_test_id("rr-repeat-kind").select_option("exactly")
    expect(rr.get_by_test_id("rr-fragment")).to_have_text("[a-z]{4}")
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"
    expect(rr.get_by_test_id("rr-repeat")).to_have_text(["4 times"])


def test_grey_option_branch_adds_an_option(rr):
    rr.get_by_test_id("rr-add-option").click()
    rr.get_by_test_id("rr-text").fill("ghi")
    assert regex(rr) == "^loc-(?:abc|def|ghi)-[a-z]{4}$"


def test_characters_and_repeats_from_the_popup(rr):
    rr.locator("[data-testid=rr-node][data-type=chars]").click()
    rr.get_by_test_id("rr-digits").check()
    rr.get_by_test_id("rr-extra").fill("_")
    rr.get_by_test_id("rr-repeat-kind").select_option("between")
    rr.get_by_test_id("rr-min").fill("2")
    rr.get_by_test_id("rr-max").fill("6")
    assert regex(rr).endswith("-[a-z0-9_]{2,6}$")
    rr.get_by_test_id("rr-repeat-kind").select_option("optional")
    assert regex(rr).endswith("-[a-z0-9_]?$")


def test_delete_undo_redo(rr):
    rr.get_by_test_id("rr-choice").locator(".rr-choice-tab").click()
    rr.get_by_test_id("rr-delete").click()
    assert regex(rr) == "^loc--[a-z]{4}$"
    rr.keyboard.press("Control+z")
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"
    rr.keyboard.press("Control+y")
    assert regex(rr) == "^loc--[a-z]{4}$"


def test_try_your_own_values(rr):
    rr.get_by_test_id("rr-try").fill("loc-abc-wxyz\nloc-xyz-wxyz\nloc-def-abcd")
    results = rr.get_by_test_id("rr-try-result")
    expect(results).to_have_count(3)
    assert [r.get_attribute("class") for r in results.all()] == ["rr-yes", "rr-no", "rr-yes"]


def test_examples_are_shown_and_match(rr):
    examples = rr.get_by_test_id("rr-example")
    expect(examples).to_have_count(8)
    for e in examples.all_inner_texts():
        assert re.fullmatch(r"loc-(abc|def)-[a-z]{4}", e)


def test_pattern_is_kept_after_a_reload(rr):
    rr.get_by_test_id("rr-add-option").click()
    rr.get_by_test_id("rr-text").fill("ghi")
    rr.reload()
    rr.wait_for_selector("body[data-ready=true]")
    assert regex(rr) == "^loc-(?:abc|def|ghi)-[a-z]{4}$"
