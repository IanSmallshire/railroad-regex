"""Regex Railroad: build a regex from a railroad diagram without writing regex."""

import re
from pathlib import Path

import pytest
from playwright.sync_api import expect

PAGE = (Path(__file__).resolve().parents[1] / "index.html").as_uri()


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
    ({"type": "chars", "lower": True, "upper": False, "digits": True, "extra": "-_]", "min": 1, "max": None}, r"[a-z0-9_\]-]+"),   # a "-" last needs no escape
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
    rr.get_by_test_id("rr-new").click()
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
    expect(rr.get_by_test_id("rr-step-value-count")).to_have_text("4")    # picked: − 4 + times
    rr.keyboard.press("Escape")
    expect(rr.get_by_test_id("rr-repeat")).to_have_text(["4 times"])


def test_grey_option_branch_asks_what_to_add(rr):
    rr.get_by_test_id("rr-add-option").click()
    expect(rr.get_by_test_id("rr-insert-menu")).to_contain_text("New option")
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"                  # nothing added until a type is picked
    rr.get_by_test_id("rr-insert-text").click()
    expect(rr.get_by_test_id("rr-text")).to_be_focused()              # ready to type the new option
    rr.locator("#rr-undo").click()                                     # adding it was one step
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"
    rr.get_by_test_id("rr-add-option").click()
    rr.get_by_test_id("rr-insert-text").click()
    rr.get_by_test_id("rr-text").fill("ghi")
    assert regex(rr) == "^loc-(?:abc|def|ghi)-[a-z]{4}$"


def test_a_new_option_can_be_characters_or_nothing(rr):
    rr.get_by_test_id("rr-add-option").click()
    rr.get_by_test_id("rr-insert-chars").click()
    assert regex(rr) == "^loc-(?:abc|def|[a-z])-[a-z]{4}$"
    rr.get_by_test_id("rr-add-option").click()
    rr.get_by_test_id("rr-insert-nothing").click()
    assert regex(rr) == "^loc-(?:abc|def|[a-z])?-[a-z]{4}$"            # a blank option: can be left out
    expect(rr.get_by_test_id("rr-remove-empty")).to_have_count(1)


def test_closing_the_new_option_menu_adds_nothing(rr):
    rr.get_by_test_id("rr-add-option").click()
    rr.keyboard.press("Escape")
    expect(rr.get_by_test_id("rr-insert-menu")).to_have_count(0)
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"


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
    rr.get_by_test_id("rr-tab-try").click()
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
    rr.get_by_test_id("rr-insert-text").click()
    rr.get_by_test_id("rr-text").fill("ghi")
    rr.reload()
    rr.wait_for_selector("body[data-ready=true]")
    assert regex(rr) == "^loc-(?:abc|def|ghi)-[a-z]{4}$"


# --- the selected-piece pane ----------------------------------------------------------------------

def test_the_selected_piece_is_edited_in_a_pane_that_follows_deletes(rr):
    expect(rr.get_by_test_id("rr-editor-empty")).to_be_visible()
    add_at(rr, -1, "text")
    expect(rr.get_by_test_id("rr-text")).to_be_focused()
    rr.get_by_test_id("rr-text").fill("x")
    rr.get_by_test_id("rr-delete").click()
    expect(rr.get_by_test_id("rr-editor-empty")).to_be_visible()      # nothing left over from the deleted piece
    add_at(rr, -1, "chars")
    rr.keyboard.press("Escape")
    rr.locator("[data-testid=rr-node][data-type=chars]").last.click()
    rr.keyboard.press("Delete")                                       # the piece has focus, not a text box
    expect(rr.get_by_test_id("rr-editor-empty")).to_be_visible()
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"
    add_at(rr, -1, "text")
    rr.keyboard.press("Delete")                                       # in the new, still empty text box
    expect(rr.get_by_test_id("rr-editor-empty")).to_be_visible()
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"


def test_undo_after_selecting_edits_the_restored_piece(rr):
    rr.locator("[data-testid=rr-node]").filter(has_text="loc").click()
    rr.get_by_test_id("rr-text").fill("lo")
    rr.keyboard.press("Escape")
    rr.keyboard.press("Control+z")
    rr.locator("[data-testid=rr-node]").filter(has_text="loc").click()
    rr.get_by_test_id("rr-text").fill("site")
    assert regex(rr) == "^site-(?:abc|def)-[a-z]{4}$"


# --- layout ------------------------------------------------------------------------------------------

def area(rr, name):
    return rr.locator(f".rr-area-{name}").bounding_box()


def test_the_layout_follows_the_sketch(rr):
    menu, inp, piece, regex_, diagram, tabs = (area(rr, n) for n in ["menu", "input", "piece", "regex", "diagram", "tabs"])
    assert menu["x"] < inp["x"] and abs(menu["y"] - inp["y"]) < 2           # M | values or a regex
    assert piece["y"] > menu["y"] and abs(piece["x"] - menu["x"]) < 2       # 1 under M
    assert regex_["y"] > piece["y"] + piece["height"] - 1                    # 2 under 1
    assert diagram["y"] > inp["y"] + inp["height"] - 1 and diagram["x"] > piece["x"] + piece["width"]  # the diagram under the input, beside 1 and 2
    assert tabs["y"] > regex_["y"] + regex_["height"] - 1 and abs(tabs["x"] - piece["x"]) < 2       # 3 under 2, on the left
    assert piece["width"] < diagram["width"] / 2


def test_the_selected_piece_pane_keeps_one_height(rr):
    empty = area(rr, "piece")["height"]
    node(rr, "def").click()
    rr.get_by_test_id("rr-repeat-kind").select_option("between")
    assert area(rr, "piece")["height"] == empty
    node(rr, "a–z").click()
    assert area(rr, "piece")["height"] == empty
    # the tallest piece (a named group) fits without scrolling
    rr.get_by_test_id("rr-input").fill(r"(?<tenant_name>[a-z0-9][a-z0-9-]{0,62})\.com")
    rr.get_by_test_id("rr-explain-go").click()
    rr.get_by_test_id("rr-group-tab").click()
    rr.get_by_test_id("rr-repeat-kind").select_option("between")
    assert rr.get_by_test_id("rr-editor").evaluate("e => e.scrollHeight <= e.clientHeight + 1")


def test_examples_and_try_your_own_are_tabs(rr):
    expect(rr.get_by_test_id("rr-example").first).to_be_visible()
    expect(rr.get_by_test_id("rr-try")).to_be_hidden()
    rr.get_by_test_id("rr-tab-try").click()
    expect(rr.get_by_test_id("rr-try")).to_be_visible()
    expect(rr.get_by_test_id("rr-example").first).to_be_hidden()
    expect(rr.get_by_test_id("rr-tab-try")).to_have_attribute("aria-selected", "true")


# --- colours ------------------------------------------------------------------------------------------

def test_the_regex_is_syntax_coloured(rr):
    kinds = call(rr, "RR.tokens(args[0]).map(t => t.kind + ':' + t.text)", r"^(?<n>a\.[a-z]{2,}|\d+)?.$")
    assert kinds == ["anchor:^", "group:(?<n>", "lit:a", "esc:\\.", "class:[a-z]", "quant:{2,}", "alt:|", "class:\\d",
                     "quant:+", "group:)", "quant:?", "any:.", "anchor:$"]
    assert rr.locator("#rr-regex .rr-tok-class").first.inner_text() == "[a-z]"
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"                       # the text is still the regex


def test_each_section_has_one_colour_in_the_regex_the_diagram_and_the_matches(rr):
    # loc, -, one of, -, [a-z]{4}: five sections
    expect(rr.get_by_test_id("rr-strip")).to_have_count(5)
    assert rr.locator("#rr-regex .rr-sec-2").inner_text() == "(?:abc|def)"
    first = rr.get_by_test_id("rr-example").first
    assert first.locator(".rr-sec-0").inner_text() == "loc"
    assert first.locator(".rr-sec-4").inner_text().isalpha()
    rr.get_by_test_id("rr-tab-try").click()
    rr.get_by_test_id("rr-try").fill("loc-def-wxyz")
    out = rr.get_by_test_id("rr-try-result")
    assert out.locator(".rr-sec-2").inner_text() == "def"
    # hovering a section lights it up in the diagram too
    rr.locator("#rr-regex .rr-sec-2").hover()
    expect(rr.locator("#rr-diagram .rr-choice.rr-sec-on")).to_have_count(1)


def test_sections_skip_text_before_a_match(rr):
    p = call(rr, "RR.parse(args[0]).pattern", TENANT_RE)
    parts = call(rr, "RR.sectionsOf(args[0], args[1]).parts", p, "x me@contoso.onmicrosoft.com or fab-rikam.onmicrosoft.com")
    assert [(x["text"], x["section"]) for x in parts] == [
        ("x me@contoso.onmicrosoft.com or ", -1), ("fab-rikam", 1), (".onmicrosoft.com", 2)]


TENANT_RE = r"(?<![\w.@-])(?<tenant_name>[a-z0-9][a-z0-9-]{0,62})\.onmicrosoft\.com"


# --- from examples ----------------------------------------------------------------------------------

@pytest.mark.parametrize("values, expected", [
    (["loc-abc-wxyz", "loc-def-abcd", "loc-abc-qrst"], "^loc-(?:abc|def)-[a-z]{4}$"),
    (["app01-prd", "web02-prd", "db03-dev"], "^[a-z]{2,3}0[0-9]-(?:dev|prd)$"),       # "0" is in the same place every time
    (["stprdlake01", "stdevlake02", "sttstraw03"], "^st[a-z]{6,7}0[0-9]$"),
    (["vm-123-x", "vm-456-y", "vm-789-z"], "^vm-[0-9]{3}-[a-z]$"),
    (["web-a10-x", "web-a12-y", "web-a10-z", "web-a12-x"], "^web-(?:a10|a12)-(?:x|y|z)$"),   # a10 / a12 kept whole
    (["rg-a", "rg_b_c"], "^(?:rg-a|rg_b_c)$"),
    (["kv-shop-prd", "kv-shop-dev", "kv-pay-prd", "kv-pay-dev", "kv-hr-tst"], "^kv-(?:hr|pay|shop)-(?:dev|prd|tst)$"),
])
def test_infer_from_examples(rr, values, expected):
    result = call(rr, "RR.infer(args[0])", values)
    assert call(rr, "RR.toRegex(args[0])", result["pattern"]) == expected
    for v in values:
        assert re.fullmatch(expected.strip("^$"), v)


MIXED = ("this-is-hjgf-fd-7654 this-gd-jdty-fd-5452 this-jg-dith-fd-7543 this-yj-jdug-fd-9467 this-ef-wkfu-fd-2345 "
         "this-jh-skhi-fd-3567 this-is-h65f-fd-7654 this-gd-jd7y-fd-5452 this-jg-dit8-fd-7543 this-yj-5dug-fd-9467 "
         "this-ef-v6fu-fd-2345 this-jh-sk7i-fd-3567").split()


@pytest.mark.parametrize("values, expected", [
    (MIXED, "^this-(?:ef|gd|is|jg|jh|yj)-[a-z0-9]{4}-fd-(?:2345|3567|5452|7543|7654|9467)$"),   # one path, not 4 shapes
    (["ab-c1dx-9", "xy-efgh-8", "pq-2ijk-7"], "^[a-z]{2}-[a-z0-9]{4}-[0-9]$"),
])
def test_values_whose_letters_and_digits_mix_line_up_by_their_delimiters(rr, values, expected):
    result = call(rr, "RR.infer(args[0])", values)
    assert call(rr, "RR.toRegex(args[0])", result["pattern"]) == expected
    assert any("lined up by their delimiters" in n for n in result["notes"])
    for v in values:
        assert re.fullmatch(expected.strip("^$"), v)


GUIDS = ["ba75f4e9-a8fc-82f4-f4d9-37ee8a5b7991", "b39b9c0a-e560-3a1a-016d-6dac86101580", "6cdfa335-7645-51d6-4129-81fee2a2e129",
         "b6bef221-d512-cc34-ffaa-aa26b4b5b2fe", "af037c8e-f7a5-0918-e525-bfea07008d4d", "beb06da8-15fd-b72a-e97a-d22f4c922af7",
         "cb34a3b2-0a9a-fafc-680d-3cd50030a7d5", "8d1964dd-008d-fbd0-c414-a52ee0629ec7"]  # made up


@pytest.mark.parametrize("values, expected", [
    (GUIDS, "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"),          # hex: letters only a to f
    (GUIDS[:4], "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"),      # fewer: decided from all of them
    ([g.upper() for g in GUIDS], "^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$"),
    (["a1-x", "2b-y", "c3-z"], "^[a-z0-9]{2}-[a-z]$"),                                    # too few letters to tell
])
def test_hex_values(rr, values, expected):
    result = call(rr, "RR.infer(args[0])", values)
    assert call(rr, "RR.toRegex(args[0])", result["pattern"]) == expected
    for v in values:
        assert re.fullmatch(expected.strip("^$"), v)


def test_hex_letters_tick_box(rr):
    decode(rr, "^x[0-9]{8}$")
    node(rr, "0–9").click()
    rr.get_by_test_id("rr-hex").check()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^x[0-9a-f]{8}$")
    expect(rr.get_by_test_id("rr-extra")).to_have_value("")                 # a–f is not repeated in "also these"
    rr.get_by_test_id("rr-extra").fill("-")
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^x[0-9a-f-]{8}$")
    rr.get_by_test_id("rr-hex").uncheck()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^x[0-9-]{8}$")
    rr.get_by_test_id("rr-lower").check()
    expect(rr.get_by_test_id("rr-hex")).to_be_disabled()                    # a–z already has a–f


def test_decoded_hex_shows_ticked(rr):
    decode(rr, "^[0-9a-f]{4}$")
    rr.locator("[data-type=chars]").first.click()
    expect(rr.get_by_test_id("rr-hex")).to_be_checked()
    expect(rr.get_by_test_id("rr-extra")).to_have_value("")


# --- special characters: written as their codes, each a piece of its own --------------------------------------

@pytest.mark.parametrize("values, expected", [
    (["\u2022 ab-12", "\u2022 cd-34", "\u2022 ef-56"], r"^\u2022 [a-z]{2}-[0-9]{2}$"),          # a bullet
    (["a b-1", "c d-2", "e f-3"], r"^[a-z]\xa0[a-z]-[0-9]$"),                  # a no-break space
    (["x\U0001F600-1", "y\U0001F600-2", "z\U0001F600-3"], r"^[a-z]\ud83d\ude00-[0-9]$"),     # an emoji
])
def test_the_builder_writes_special_characters_as_codes(rr, values, expected):
    result = call(rr, "RR.infer(args[0])", values)
    assert call(rr, "RR.toRegex(args[0])", result["pattern"]) == expected
    assert any("special characters" in n for n in result["notes"])
    assert call(rr, "args[1].every((v) => new RegExp(args[0]).test(v))", expected, values)


@pytest.mark.parametrize("source, pieces", [
    (r"^• x$", ["•", " x"]),
    ("^• x$", ["•", " x"]),                     # typed as the character itself: written as its code
    (r"^a\xa0b$", ["a", " ", "b"]),
    ("^a\U0001F600b$", ["a", "\U0001F600", "b"]),         # an emoji stays one piece
])
def test_decoding_makes_each_special_character_a_piece(rr, source, pieces):
    got = call(rr, "RR.parse(args[0]).pattern.items.filter((n) => n.type === 'text').map((n) => n.text)", source)
    assert got == pieces


def test_a_special_character_is_drawn_with_its_code_and_can_be_changed(rr):
    decode(rr, r"^• x$")
    box = rr.get_by_test_id("rr-diagram").locator(".rr-code")
    expect(box).to_have_count(1)
    expect(box).to_contain_text("• U+2022")
    box.click()
    expect(rr.get_by_test_id("rr-code-hint")).to_contain_text("bullet")
    rr.get_by_test_id("rr-code").fill("00a0")
    expect(rr.get_by_test_id("rr-regex")).to_have_text(r"^\xa0 x$")
    expect(box).to_contain_text("NBSP U+00A0")
    rr.get_by_test_id("rr-code").fill("zz")                              # not a code: nothing changes
    expect(rr.get_by_test_id("rr-regex")).to_have_text(r"^\xa0 x$")


def test_convert_to_characters_is_not_hex(rr):
    assert call(rr, 'RR.toRegexBody([RR.textToChars(RR.make("text", { text: "abcdef12" }))])') == "[a-z0-9]{8}"


def test_different_layouts_stay_separate_options(rr):
    values = ["a-b1", "c-2d", "x-y-z", "q-r-s"]
    result = call(rr, "RR.infer(args[0])", values)
    got = call(rr, "RR.toRegex(args[0])", result["pattern"])
    assert got.startswith("^(?:") and got.count("|") >= 1
    for v in values:
        assert re.fullmatch(got.strip("^$"), v)


def test_build_the_diagram_from_pasted_values(rr):
    start_empty(rr)
    rr.get_by_test_id("rr-input").fill("loc-abc-wxyz\nloc-def-abcd\n\nloc-abc-qrst\n")
    rr.get_by_test_id("rr-learn-go").click()
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"
    expect(rr.get_by_test_id("rr-notes")).to_contain_text("3 values, 1 shape")
    results = rr.get_by_test_id("rr-try-result")
    expect(results).to_have_count(3)                                 # the values are tried against the new pattern
    assert {r.get_attribute("class") for r in results.all()} == {"rr-yes"}
    rr.keyboard.press("Control+z")
    assert regex(rr) == "^$"


def test_drop_a_text_file_of_values(rr):
    data = rr.evaluate_handle("""() => { const dt = new DataTransfer();
        dt.items.add(new File(["kv-shop-prd\\nkv-pay-dev\\nkv-pay-prd\\n"], "names.txt", {type: "text/plain"})); return dt; }""")
    rr.get_by_test_id("rr-input").dispatch_event("drop", {"dataTransfer": data})
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^kv-(?:pay|shop)-(?:dev|prd)$")


def test_an_empty_option_has_a_red_cross_that_removes_it(rr):
    rr.get_by_test_id("rr-choice").locator(".rr-choice-tab").click()
    rr.get_by_role("button", name="+ Add “nothing”").click()
    assert regex(rr) == "^loc-(?:abc|def)?-[a-z]{4}$"
    expect(rr.get_by_test_id("rr-remove-empty")).to_have_count(1)
    rr.get_by_test_id("rr-remove-empty").click()
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"
    expect(rr.get_by_test_id("rr-remove-empty")).to_have_count(0)


def test_deleting_the_last_piece_of_an_option_leaves_a_removable_empty_option(rr):
    rr.locator("[data-testid=rr-node]").filter(has_text="def").click()
    rr.get_by_test_id("rr-delete").click()
    assert regex(rr) == "^loc-(?:abc)?-[a-z]{4}$"
    rr.get_by_test_id("rr-remove-empty").click()
    assert regex(rr) == "^loc-abc-[a-z]{4}$"


# --- groups ------------------------------------------------------------------------------------------

def node(rr, text):
    """Pieces whose visible label is exactly `text` (the hover title is not counted)."""
    return rr.locator("[data-testid=rr-node]").filter(has=rr.locator("text", has_text=re.compile(f"^{re.escape(text)}$")))


def test_group_model(rr):
    g = {"type": "group", "min": 0, "max": 1, "items": [
        {"type": "text", "text": "-", "min": 1, "max": 1},
        {"type": "chars", "lower": False, "upper": False, "digits": True, "extra": "", "min": 2, "max": 2}]}
    assert call(rr, "RR.nodeRegex(args[0])", g) == "(?:-[0-9]{2})?"
    assert call(rr, "RR.describeNode(args[0])", g) == 'optionally ("-", then 2 digits)'
    g["min"], g["max"] = 1, 1
    assert call(rr, "RR.nodeRegex(args[0])", g) == "-[0-9]{2}"      # once: no brackets needed
    one = {"type": "group", "min": 1, "max": 3, "items": [{"type": "text", "text": "x", "min": 1, "max": 1}]}
    assert call(rr, "RR.nodeRegex(args[0])", one) == "x{1,3}"


def test_shift_click_a_run_and_group_it(rr):
    # loc - (abc|def) - [a-z]{4}: group the last "-" with the letters and make the group optional
    dashes = node(rr, "-")
    dashes.nth(1).click()
    rr.locator("[data-testid=rr-node][data-type=chars]").click(modifiers=["Shift"])
    expect(rr.get_by_test_id("rr-editor")).to_contain_text("2 pieces")
    rr.get_by_test_id("rr-group-them").click()
    expect(rr.get_by_test_id("rr-group")).to_have_count(1)
    rr.get_by_test_id("rr-repeat-kind").select_option("optional")
    assert regex(rr) == "^loc-(?:abc|def)(?:-[a-z]{4})?$"
    for e in rr.get_by_test_id("rr-example").all_inner_texts():
        assert re.fullmatch(r"loc-(abc|def)(-[a-z]{4})?", e), e
    rr.get_by_test_id("rr-ungroup").click()
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"


def test_put_one_piece_in_a_group_then_add_to_it(rr):
    rr.locator("[data-testid=rr-node][data-type=chars]").click()
    rr.get_by_test_id("rr-group-them").click()
    group = rr.get_by_test_id("rr-group")
    expect(group).to_have_count(1)
    # the group's own + points add inside it: the last + inside the group is the one before the group's end
    plus_in_group = rr.evaluate("""() => { const g = document.querySelector('[data-testid=rr-group] rect').getBoundingClientRect();
        return Array.from(document.querySelectorAll('[data-testid=rr-plus]')).map((p, i) => [i, p.getBoundingClientRect()])
          .filter(([, r]) => r.left > g.left && r.right < g.right).map(([i]) => i); }""")
    add_at(rr, plus_in_group[-1], "text")
    rr.get_by_test_id("rr-text").fill("01")
    rr.keyboard.press("Escape")
    rr.get_by_test_id("rr-group").locator(".rr-choice-tab").click()
    rr.get_by_test_id("rr-repeat-kind").select_option("atleast")
    assert regex(rr) == "^loc-(?:abc|def)-(?:[a-z]{4}01)+$"


def test_delete_a_run(rr):
    node(rr, "loc").click()
    node(rr, "-").first.click(modifiers=["Shift"])
    rr.keyboard.press("Delete")
    assert regex(rr) == "^(?:abc|def)-[a-z]{4}$"


def test_insert_an_empty_group(rr):
    start_empty(rr)
    add_at(rr, 0, "group")
    expect(rr.get_by_test_id("rr-group")).to_have_count(1)
    expect(rr.get_by_test_id("rr-editor")).to_contain_text("An empty group")


NAMES = (Path(__file__).resolve().parent / "fixtures" / "railroad-names.txt").read_text().splitlines()  # made-up names


def test_a_sometimes_missing_delimiter_is_optional_not_a_second_copy(rr):
    result = call(rr, "RR.infer(args[0])", NAMES)
    assert call(rr, "RR.toRegex(args[0])", result["pattern"]) == "^org-(?:t9r4|w4c7)-?(?:dev|npd|prd|tst)-euw-0[0-9]{2}-q[0-9]{2}$"
    assert result["delimiters"][0]["text"] == 'Delimiter "-": mandatory in 4 places; optional in 1 place (after "t9r4")'
    for v in NAMES:
        assert re.fullmatch(r"org-(?:t9r4|w4c7)-?(?:dev|npd|prd|tst)-euw-0[0-9]{2}-q[0-9]{2}", v)


def test_the_delimiter_summary_is_shown_first(rr):
    rr.get_by_test_id("rr-input").fill("\n".join(NAMES))
    rr.get_by_test_id("rr-learn-go").click()
    expect(rr.get_by_test_id("rr-delimiter")).to_have_text(['Delimiter "-": mandatory in 4 places; optional in 1 place (after "t9r4")'])
    expect(rr.get_by_test_id("rr-notes").locator("li").first).to_have_attribute("data-testid", "rr-delimiter")
    expect(rr.get_by_test_id("rr-choice")).to_have_count(2)          # one diagram, not two copies


def test_one_of_several_delimiters(rr):
    result = call(rr, "RR.infer(args[0])", ["a-1", "a_2", "b-3", "b_1"])
    assert call(rr, "RR.toRegex(args[0])", result["pattern"]) == "^(?:a|b)(?:-|_)(?:1|2|3)$"  # repeating values: one of them
    assert "one of several delimiters" in result["delimiters"][0]["text"]


def test_each_branch_has_a_red_cross_that_removes_it(rr):
    expect(rr.get_by_test_id("rr-remove-branch")).to_have_count(2)  # abc and def
    rr.get_by_test_id("rr-remove-branch").first.click()
    assert regex(rr) == "^loc-def-[a-z]{4}$"
    rr.get_by_test_id("rr-remove-branch").click()                     # the last option: the choice goes too
    assert regex(rr) == "^loc--[a-z]{4}$"
    expect(rr.get_by_test_id("rr-choice")).to_have_count(0)
    rr.keyboard.press("Control+z")
    assert regex(rr) == "^loc-def-[a-z]{4}$"


def test_removing_a_branch_with_the_selected_piece_clears_the_pane(rr):
    node(rr, "def").click()
    rr.get_by_test_id("rr-remove-branch").nth(1).click()
    expect(rr.get_by_test_id("rr-editor-empty")).to_be_visible()
    assert regex(rr) == "^loc-abc-[a-z]{4}$"


# --- explain a regex ---------------------------------------------------------------------------------

TENANT = r"(?<![\w.@-])(?<tenant_name>[a-z0-9][a-z0-9-]{0,62})\.onmicrosoft\.com"


@pytest.mark.parametrize("source", [
    TENANT,
    r"^loc-(?:abc|def)-[a-z]{4}$",
    r"^(?<sa>st[a-z0-9]{3,22})$",
    r"\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b",
    r"[^\s/]+",
    r"(x)\1",
    r"(?=.*[0-9])[A-Z][a-z]+",
    r"a(?:bc)*d?",
    r"[\w.-]+@[\w-]+\.com",
    r"^(?=[A-Z0-9][A-Z0-9@._%+-]{5,20}$)[A-Z0-9._%+-]{1,64}@(?:(?=[A-Z0-9-]{1,63}\.)[A-Z0-9]+(?:-[A-Z0-9]+)*\.){1,8}[A-Z]{2,63}$",
    r'(?:resource|data)\s+"azurerm_synapse_workspace"\s+"[^"]+"\s*\{[^}]*?(?<![\w-])name\s*=\s*"(?<synapse_workspace>[^"\n]+)"',
    r"""(?<![\w-])["']?subnet[_-]?name["']?\s*(?:=>|=|:)\s*(["'])(?<subnet>[^"'\n]+)\1""",
    r"a+?b{2,5}?c??",                    # lazy repeats are kept
    r"(?:\bab\B|^c$)",
    r"(?<q>[a-z])x\k<q>",
])
def test_a_regex_draws_and_gives_itself_back(rr, source):
    result = call(rr, "RR.parse(args[0])", source)
    assert result["error"] is None
    assert call(rr, "RR.toRegex(args[0])", result["pattern"]) == source


@pytest.mark.parametrize("source, back", [
    (r"a(b|)c", "ab?c"),                    # a group with an empty option: optional
    (r"[a-z0-9-_]", "[a-z0-9_-]"),
    (r"/abc/i", "abc"),
    (r"\d{2}", "[0-9]{2}"),
])
def test_a_regex_is_drawn_as_an_equivalent(rr, source, back):
    assert call(rr, "RR.toRegex(RR.parse(args[0]).pattern)", source) == back


def test_the_tenant_regex_pieces(rr):
    p = call(rr, "RR.parse(args[0]).pattern", TENANT)
    look, named, text = p["items"]
    assert (look["type"], look["look"]) == ("group", "notBehind")
    assert look["items"][0]["extra"] == "_.@-" and look["items"][0]["lower"] and look["items"][0]["digits"]
    assert (named["name"], len(named["items"])) == ("tenant_name", 2)
    assert (named["items"][1]["min"], named["items"][1]["max"]) == (0, 62)
    assert text == {**text, "type": "text", "text": ".onmicrosoft.com"}
    assert p["whole"] is False
    assert "not just after" in call(rr, "RR.sentence(args[0])", p)


def test_an_invalid_regex_says_why(rr):
    rr.get_by_test_id("rr-input").fill("(a+")
    rr.get_by_test_id("rr-explain-go").click()
    expect(rr.get_by_test_id("rr-explain-error")).to_contain_text("Unterminated group")
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"         # the diagram is left alone


def test_explain_draws_the_regex_and_undo_brings_the_old_one_back(rr):
    rr.get_by_test_id("rr-input").fill(TENANT)
    rr.get_by_test_id("rr-input").press("Control+Enter")
    assert regex(rr) == TENANT
    expect(rr.get_by_test_id("rr-explain-same")).to_have_text("The diagram gives back the same regex.")
    expect(rr.get_by_test_id("rr-group-tab")).to_have_text(["not just after ▾", "saved as tenant_name ▾"])
    expect(rr.get_by_test_id("rr-notes")).to_contain_text('saves what it matches under the name "tenant_name"')
    # the examples it draws really match
    for v in rr.get_by_test_id("rr-example").all_inner_texts():
        assert re.search(r"(?<![\w.@-])(?P<t>[a-z0-9][a-z0-9-]{0,62})\.onmicrosoft\.com", v)
    rr.locator("#rr-undo").click()                              # (Ctrl+Z here would undo the typing in the box)
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"


def test_a_group_can_be_named_and_turned_into_a_check(rr):
    rr.get_by_test_id("rr-input").fill(TENANT)
    rr.get_by_test_id("rr-explain-go").click()
    rr.get_by_test_id("rr-group-tab").nth(1).click()
    rr.get_by_test_id("rr-group-name").fill("tenant")
    assert "(?<tenant>" in regex(rr)
    rr.get_by_test_id("rr-group-tab").first.click()
    rr.get_by_test_id("rr-look").select_option("behind")
    assert regex(rr).startswith(r"(?<=[\w.@-])")


def test_examples_are_one_per_line(rr):
    boxes = [e.bounding_box() for e in rr.get_by_test_id("rr-example").all()]
    assert len(boxes) > 2
    assert all(b["y"] > a["y"] + a["height"] - 1 for a, b in zip(boxes, boxes[1:]))   # each below the one before
    assert len({round(b["x"]) for b in boxes}) == 1                                      # lined up on the left


# --- size and wrapping ----------------------------------------------------------------------------------

LONG = r"^rg-(?:core|app|data|net)-(?:dev|tst|prd)-(?:uks|ukw|euw)-[0-9]{3}(?:-[a-z]{2,4})?_(?:blue|green)\.[A-Z][a-z]+-v[0-9]+$"


def scale(rr):
    return rr.get_by_test_id("rr-diagram").evaluate("s => s.getBoundingClientRect().width / s.viewBox.baseVal.width")


def test_a_short_diagram_is_one_row(rr):
    expect(rr.get_by_test_id("rr-diagram")).to_have_attribute("data-rows", "1")
    expect(rr.get_by_test_id("rr-wrap")).to_have_count(0)
    assert scale(rr) >= 1.15 - 0.01


def test_a_long_diagram_wraps_into_rows_and_keeps_its_size(rr):
    rr.set_viewport_size({"width": 1920, "height": 1080})
    rr.get_by_test_id("rr-input").fill(LONG)
    rr.get_by_test_id("rr-explain-go").click()
    rows = int(rr.get_by_test_id("rr-diagram").get_attribute("data-rows"))
    assert rows >= 2
    expect(rr.get_by_test_id("rr-wrap")).to_have_count(rows - 1)      # a line back to the left between rows
    assert scale(rr) >= 1.15 - 0.01                                    # never squeezed to fit
    canvas = rr.locator("#rr-diagram").evaluate("c => [c.scrollWidth, c.clientWidth]")
    assert canvas[0] <= canvas[1]                                      # no sideways scrolling
    # every piece is still there, in order, and the + at the end of a row adds there
    assert regex(rr) == LONG
    expect(rr.get_by_test_id("rr-strip")).to_have_count(call(rr, "RR.ui.pattern.items.length", None))


def test_a_narrower_window_gives_more_rows(rr):
    rr.get_by_test_id("rr-input").fill(LONG)
    rr.get_by_test_id("rr-explain-go").click()
    rr.set_viewport_size({"width": 1920, "height": 1080})
    wide = int(rr.get_by_test_id("rr-diagram").get_attribute("data-rows"))
    rr.set_viewport_size({"width": 1100, "height": 900})
    expect(rr.get_by_test_id("rr-diagram")).not_to_have_attribute("data-rows", str(wide))
    assert int(rr.get_by_test_id("rr-diagram").get_attribute("data-rows")) > wide


# --- the divider between the columns -------------------------------------------------------------------

def test_the_divider_moves_and_is_kept(rr):
    sp = rr.get_by_test_id("rr-splitter").bounding_box()
    before = area(rr, "piece")["width"]
    x, y = sp["x"] + sp["width"] / 2, sp["y"] + 40
    rr.mouse.move(x, y)
    rr.mouse.down()
    rr.mouse.move(x + 150, y, steps=5)
    rr.mouse.up()
    wider = area(rr, "piece")["width"]
    assert abs(wider - (before + 150)) < 3
    assert area(rr, "diagram")["x"] > area(rr, "piece")["x"] + wider          # the diagram gives way
    rr.reload()
    rr.wait_for_selector("body[data-ready=true]")
    assert abs(area(rr, "piece")["width"] - wider) < 3                      # kept
    rr.get_by_test_id("rr-splitter").focus()
    rr.keyboard.press("ArrowLeft")
    assert abs(area(rr, "piece")["width"] - (wider - 16)) < 3
    rr.get_by_test_id("rr-splitter").dblclick()                             # back to the default
    assert abs(area(rr, "piece")["width"] - before) < 3


def test_the_divider_stops_at_a_sensible_width(rr):
    sp = rr.get_by_test_id("rr-splitter").bounding_box()
    x, y = sp["x"] + sp["width"] / 2, sp["y"] + 40
    rr.mouse.move(x, y)
    rr.mouse.down()
    rr.mouse.move(20, y, steps=5)
    rr.mouse.up()
    assert rr.get_by_test_id("rr-col-left").bounding_box()["width"] >= 280 - 1


def test_removing_an_option_of_several_pieces_asks_first(rr):
    rr.get_by_test_id("rr-input").fill("^(?:ab-[0-9]|cd)$")
    rr.get_by_test_id("rr-explain-go").click()
    browser_dialogs = []
    rr.on("dialog", lambda d: (browser_dialogs.append(d.message), d.dismiss()))
    rr.get_by_test_id("rr-remove-branch").first.click()                # ab- then a digit: 2 pieces
    ask = rr.get_by_test_id("rr-ask")
    expect(ask).to_be_visible()
    expect(ask).to_contain_text("2 pieces")
    rr.get_by_test_id("rr-ask-no").click()
    expect(ask).to_have_count(0)
    assert regex(rr) == "^(?:ab-[0-9]|cd)$"                            # said no: kept
    rr.get_by_test_id("rr-remove-branch").first.click()
    rr.keyboard.press("Escape")                                         # Escape says no too
    expect(ask).to_have_count(0)
    assert regex(rr) == "^(?:ab-[0-9]|cd)$"
    rr.get_by_test_id("rr-remove-branch").first.click()
    rr.get_by_test_id("rr-ask-yes").click()
    assert regex(rr) == "^cd$"
    assert browser_dialogs == []                                        # never the browser's own confirm


def test_removing_a_one_piece_option_does_not_ask(rr):
    rr.get_by_test_id("rr-remove-branch").first.click()
    expect(rr.get_by_test_id("rr-ask")).to_have_count(0)
    assert regex(rr) == "^loc-def-[a-z]{4}$"


def test_the_insert_menu_puts_containers_below_a_line_with_samples(rr):
    rr.get_by_test_id("rr-plus").first.click()
    menu = rr.get_by_test_id("rr-insert-menu")
    order = menu.evaluate("m => Array.from(m.querySelectorAll('button, hr')).map(e => e.dataset.testid || e.tagName)")
    assert order == ["rr-insert-text", "rr-insert-chars", "rr-insert-any", "HR", "rr-insert-choice", "rr-insert-group",
                     "HR", "rr-insert-check", "rr-insert-edge"]          # no "Same text again": nothing is captured yet
    expect(menu.locator("button .rr-sample")).to_have_count(7)        # a sample drawing beside each
    sample, words = (menu.get_by_test_id("rr-insert-text").locator(sel).bounding_box() for sel in [".rr-sample", ".rr-menu-words"])
    assert sample["x"] > words["x"] + words["width"] - 1                # on the right


# --- checks, edges, back references, lazy repeats ----------------------------------------------------

QUOTED = r"""(["'])(?<value>[^"'\n]+)\1"""


def test_a_back_reference_points_at_its_group(rr):
    p = call(rr, "RR.parse(args[0]).pattern", QUOTED)
    quote, value, ref = p["items"]
    assert quote["capture"] and value["name"] == "value"
    assert ref["type"] == "ref" and ref["to"] == quote["id"]


def test_a_back_reference_is_drawn_with_a_dotted_line_to_its_group(rr):
    rr.get_by_test_id("rr-input").fill(QUOTED)
    rr.get_by_test_id("rr-explain-go").click()
    assert regex(rr) == QUOTED
    link = rr.get_by_test_id("rr-link")
    expect(link).to_have_count(1)
    expect(link).to_contain_text("same text as group 1")
    group = rr.locator(f'[data-testid=rr-group][data-id="{link.get_attribute("data-to")}"]')
    expect(group).to_have_class(re.compile("rr-linked"))
    expect(group.get_by_test_id("rr-group-tab")).to_contain_text("group 1 (captured)")
    expect(rr.get_by_test_id("rr-diagram").locator("[data-type=ref]")).to_contain_text("same as group 1")
    # every example closes with the quote it opened with, and the colours still work
    values = rr.get_by_test_id("rr-example").all_inner_texts()
    assert values
    for value in values:
        assert value[0] == value[-1] and value[0] in "\"'"
    expect(rr.get_by_test_id("rr-example").first.locator("span.rr-sec")).to_have_count(3)


def test_naming_the_group_turns_the_reference_into_a_named_one(rr):
    rr.get_by_test_id("rr-input").fill(QUOTED)
    rr.get_by_test_id("rr-explain-go").click()
    rr.get_by_test_id("rr-group-tab").first.click()
    rr.get_by_test_id("rr-group-name").fill("q")
    assert regex(rr) == r"""(?<q>["'])(?<value>[^"'\n]+)\k<q>"""
    expect(rr.get_by_test_id("rr-link")).to_contain_text('same text as "q"')


def test_the_menu_adds_a_check_an_edge_and_same_text_again(rr):
    start_empty(rr)
    rr.locator("#rr-whole").uncheck()
    rr.get_by_test_id("rr-plus").first.click()
    rr.get_by_test_id("rr-insert-edge").click()
    assert regex(rr) == "^"
    rr.get_by_test_id("rr-edge").select_option("word")
    assert regex(rr) == r"\b"
    rr.get_by_test_id("rr-plus").last.click()
    rr.get_by_test_id("rr-insert-check").click()
    expect(rr.get_by_test_id("rr-look")).to_have_value("ahead")
    assert regex(rr) == r"\b(?=)"
    rr.get_by_test_id("rr-input").fill("(?<x>a)b")
    rr.get_by_test_id("rr-explain-go").click()
    rr.get_by_test_id("rr-plus").last.click()
    rr.get_by_test_id("rr-insert-ref").click()                        # offered now that a group is saved
    rr.get_by_test_id("rr-ref-choice").first.click()                  # which group: there is one
    assert regex(rr) == r"(?<x>a)b\k<x>"


def test_a_repeat_can_be_made_lazy(rr):
    rr.get_by_test_id("rr-input").fill("a[0-9]{1,3}b")
    rr.get_by_test_id("rr-explain-go").click()
    rr.locator("[data-type=chars]").click()
    rr.get_by_test_id("rr-lazy").check()
    assert regex(rr) == "a[0-9]{1,3}?b"
    expect(rr.get_by_test_id("rr-repeat-steps")).to_contain_text("fewest")   # picked: its steppers show it
    rr.keyboard.press("Escape")
    expect(rr.get_by_test_id("rr-repeat")).to_contain_text("fewest")
    rr.locator("[data-type=chars]").click()
    rr.get_by_test_id("rr-lazy").uncheck()
    assert regex(rr) == "a[0-9]{1,3}b"


# --- each column scrolls on its own --------------------------------------------------------------

def test_the_left_and_right_columns_scroll_on_their_own(rr):
    rr.set_viewport_size({"width": 1280, "height": 600})
    left, right = rr.get_by_test_id("rr-col-left"), rr.get_by_test_id("rr-col-right")
    assert left.evaluate("e => e.scrollHeight > e.clientHeight")          # the left column is taller than the window
    diagram_y = area(rr, "diagram")["y"]
    left.evaluate("e => e.scrollTo(0, e.scrollHeight)")
    assert left.evaluate("e => e.scrollTop") > 0
    assert area(rr, "diagram")["y"] == diagram_y                         # the right column stays put
    assert rr.evaluate("window.scrollY") == 0                            # the page itself does not scroll
    assert right.evaluate("e => e.scrollTop") == 0


def test_a_menu_follows_its_plus_and_closes_once_it_is_out_of_sight(rr):
    rr.set_viewport_size({"width": 1280, "height": 600})
    rr.get_by_test_id("rr-col-right").evaluate("e => { e.style.paddingBottom = '2000px'; }")
    plus = rr.get_by_test_id("rr-plus").first
    plus.click()
    menu = rr.get_by_test_id("rr-insert-menu")
    gap = menu.bounding_box()["y"] - plus.bounding_box()["y"]
    rr.get_by_test_id("rr-col-right").evaluate("e => e.scrollTo(0, 30)")
    expect(menu).to_be_visible()
    # it moves with the + (on the next frame)
    rr.wait_for_function("""gap => {
        const m = document.querySelector('[data-testid=rr-insert-menu]'), p = document.querySelector('[data-testid=rr-plus]');
        return m && Math.abs(m.getBoundingClientRect().y - p.getBoundingClientRect().y - gap) < 2; }""", arg=gap)
    rr.get_by_test_id("rr-col-right").evaluate("e => e.scrollTo(0, 1500)")
    expect(menu).to_have_count(0)


def test_one_column_on_a_narrow_screen(rr):
    rr.set_viewport_size({"width": 700, "height": 600})
    menu, inp, diagram, piece = (area(rr, n) for n in ["menu", "input", "diagram", "piece"])
    assert menu["y"] < inp["y"] < diagram["y"] < piece["y"]              # stacked: start, input, diagram, piece …
    assert abs(menu["x"] - diagram["x"]) < 2
    assert rr.evaluate("document.documentElement.scrollHeight > innerHeight")  # and the page scrolls


# --- verbose regexes and Python's spellings ------------------------------------------------------

FORMAT_SPEC = r"""^                        # Start of string
(?:                      # Optional non-capturing group (fill and alignment)
  (?P<fill>.)?           # Optional fill character (any character)
  (?P<align>[<>=^])      # Alignment character
)?                       # End of optional non-capturing group (fill and alignment)
(?P<alt>[#])?            # Optional alternate form character (the hash symbol)
(?P<width>0|[1-9]\d*)?   # Optional width specifier, can be zero but not have leading zeros
(?P<version_spec>.*)?    # Optional version format specifier
$                        # End of string"""


@pytest.mark.parametrize("source, compact", [
    ("a b\n c", "abc"),
    ("a  # a comment\nb", "ab"),
    ("[ #] x", "[ #]x"),                    # inside [ … ] a space and # are characters
    ("a\\ b\\#c", "a\\ b\\#c"),             # so are an escaped space and #
    ("[]# ] y", "[]# ]y"),                  # a ] first in a class is a character
])
def test_compact_leaves_out_layout_and_comments(rr, source, compact):
    assert call(rr, "RR.compact(args[0])", source) == compact


def test_a_verbose_regex_with_comments_is_decoded(rr):
    rr.get_by_test_id("rr-input").fill(FORMAT_SPEC)
    rr.get_by_test_id("rr-explain-go").click()
    expect(rr.get_by_test_id("rr-explain-error")).to_be_hidden()
    assert regex(rr) == r"^(?:(?<fill>.)?(?<align>[<>=\^]))?(?<alt>#)?(?<width>(?:0|[1-9][0-9]*))?(?<version_spec>.*)?$"
    expect(rr.get_by_test_id("rr-notes")).to_contain_text("verbose form")
    expect(rr.get_by_test_id("rr-notes")).to_contain_text("(?P<name>…)")
    expect(rr.get_by_test_id("rr-group-tab")).to_have_count(6)          # 5 named groups in an optional one
    for v in rr.get_by_test_id("rr-example").all_inner_texts():
        assert re.fullmatch(FORMAT_SPEC, v, re.X | re.S)


@pytest.mark.parametrize("source, back", [
    ("(?x) a b  # letters", "ab"),
    ("(?P<q>['\"])x(?P=q)", "(?<q>['\"])x\\k<q>"),
    ("[(?P<a>)]", "[(?P<a>)]"),             # in a class it is just characters
])
def test_x_flag_and_python_groups(rr, source, back):
    rr.get_by_test_id("rr-input").fill(source)
    rr.get_by_test_id("rr-explain-go").click()
    expect(rr.get_by_test_id("rr-explain-error")).to_be_hidden()
    assert call(rr, "RR.toRegex(RR.parse(args[0]).pattern)", source) == back


# --- a text piece can be split, or made characters ------------------------------------------------

def decode(rr, source):
    rr.get_by_test_id("rr-input").fill(source)
    rr.get_by_test_id("rr-explain-go").click()


def test_split_a_text_into_parts(rr):
    decode(rr, "^loc-abc01$")
    node(rr, "loc-abc01").click()
    rr.get_by_test_id("rr-split-parts").click()
    assert regex(rr) == "^loc-abc01$"
    expect(rr.locator("[data-type=text]")).to_have_count(4)
    expect(rr.get_by_test_id("rr-text")).to_have_value("loc")       # the first part is selected


def test_split_at_the_cursor_and_around_a_selection(rr):
    decode(rr, "^loc-abc$")
    node(rr, "loc-abc").click()
    box = rr.get_by_test_id("rr-text")
    box.evaluate("e => e.setSelectionRange(3, 3)")
    rr.get_by_test_id("rr-split-cursor").click()
    expect(rr.locator("[data-type=text]")).to_have_count(2)
    expect(box).to_have_value("loc")
    node(rr, "-abc").click()
    box.evaluate("e => e.setSelectionRange(1, 3)")                  # "ab" picked out of "-abc"
    rr.get_by_test_id("rr-split-cursor").click()
    expect(rr.locator("[data-type=text]")).to_have_count(4)
    expect(box).to_have_value("ab")                                  # the cut-out part is selected
    assert regex(rr) == "^loc-abc$"


def test_splitting_a_repeated_text_keeps_it_repeating_together(rr):
    decode(rr, "^(?:ab)+$")
    node(rr, "ab").click()
    rr.get_by_test_id("rr-text").evaluate("e => e.setSelectionRange(1, 1)")
    rr.get_by_test_id("rr-split-cursor").click()
    assert regex(rr) == "^(?:ab)+$"
    expect(rr.get_by_test_id("rr-group")).to_have_count(1)


def test_make_a_text_into_characters_of_its_length(rr):
    decode(rr, "^Ab-12$")
    node(rr, "Ab-12").click()
    expect(rr.get_by_test_id("rr-to-chars-hint")).to_contain_text("5 ")
    rr.get_by_test_id("rr-to-chars").click()
    assert regex(rr) == "^[a-zA-Z0-9-]{5}$"
    expect(rr.get_by_test_id("rr-editor")).to_contain_text("Characters")
    rr.locator("#rr-undo").click()
    assert regex(rr) == "^Ab-12$"


def test_the_text_actions_follow_the_typing(rr):
    start_empty(rr)
    add_at(rr, 0, "text")
    for b in ["rr-split-cursor", "rr-split-parts", "rr-to-chars"]:
        expect(rr.get_by_test_id(b)).to_be_disabled()
    rr.get_by_test_id("rr-text").fill("ab")
    expect(rr.get_by_test_id("rr-split-cursor")).to_be_enabled()
    expect(rr.get_by_test_id("rr-split-parts")).to_be_disabled()   # all letters: nothing to split between
    expect(rr.get_by_test_id("rr-to-chars")).to_be_enabled()
    rr.get_by_test_id("rr-text").fill("ab1")
    expect(rr.get_by_test_id("rr-split-parts")).to_be_enabled()


# --- big diagrams: wrapping inside groups, zoom, pan and the map ----------------------------------

URL_RULE = (Path(__file__).resolve().parent / "fixtures" / "url-rule.txt").read_text().strip()


def canvas(rr):
    return rr.locator("#rr-diagram")


def svg_size(rr):
    return rr.locator("#rr-diagram svg").evaluate("s => [+s.getAttribute('width'), +s.getAttribute('height')]")


def test_a_long_group_wraps_inside_its_frame(rr):
    rr.set_viewport_size({"width": 1400, "height": 900})
    long = r"x(?<id>alpha\d-bravo\d-charlie\d-delta\d-echo\d-foxtrot\d-golf\d-hotel\d-india\d-juliet\d)"
    decode(rr, long)
    assert regex(rr) == r"x(?<id>alpha[0-9]-bravo[0-9]-charlie[0-9]-delta[0-9]-echo[0-9]-foxtrot[0-9]-golf[0-9]-hotel[0-9]-india[0-9]-juliet[0-9])"
    assert rr.get_by_test_id("rr-inner-wrap").count() >= 1                    # rows inside the group
    w, _ = svg_size(rr)
    assert w <= canvas(rr).evaluate("c => c.clientWidth")                   # so it fits the pane's width


def test_a_short_group_is_not_wrapped(rr):
    decode(rr, "^(?:ab-[0-9]+)?cd$")
    expect(rr.get_by_test_id("rr-inner-wrap")).to_have_count(0)


def test_the_url_rule_is_drawn_and_gives_itself_back_equivalently(rr):
    decode(rr, URL_RULE)
    expect(rr.get_by_test_id("rr-explain-error")).to_be_hidden()
    assert rr.get_by_test_id("rr-inner-wrap").count() >= 1
    back = regex(rr)
    for v in ["https://contoso-app.net/path", "ftp://files.contoso.net", "https://www.microsoft.com/x", "http://localhost:8080",
              "see https://a.example.com", "wss://socket.contoso.io/a.b?c=d."]:
        py = lambda r: re.sub(r"\(\?<(?=[A-Za-z_])", "(?P<", r)
        ours, theirs = re.search(py(back), v), re.search(py(URL_RULE), v)
        assert (ours and ours.group(0)) == (theirs and theirs.group(0)), v


def test_zoom_buttons_and_fit_width(rr):
    decode(rr, URL_RULE)
    w100, h100 = svg_size(rr)
    expect(rr.get_by_test_id("rr-zoom-level")).to_have_text("100%")
    rr.get_by_test_id("rr-zoom-out").click()
    expect(rr.get_by_test_id("rr-zoom-level")).to_have_text("80%")
    assert abs(svg_size(rr)[0] - w100 * 0.8) <= 1
    rr.get_by_test_id("rr-zoom-in").click()
    rr.get_by_test_id("rr-zoom-in").click()
    expect(rr.get_by_test_id("rr-zoom-level")).to_have_text("125%")
    rr.get_by_test_id("rr-zoom-fit").click()
    assert svg_size(rr)[0] <= canvas(rr).evaluate("c => c.clientWidth")
    rr.get_by_test_id("rr-zoom-reset").click()
    assert svg_size(rr) == [w100, h100]
    # the zoom stays as the diagram is changed
    rr.get_by_test_id("rr-zoom-out").click()
    node(rr, "localhost").click()
    rr.get_by_test_id("rr-text").fill("localhost2")
    expect(rr.get_by_test_id("rr-zoom-level")).to_have_text("80%")


def test_ctrl_wheel_zooms(rr):
    decode(rr, URL_RULE)
    box = canvas(rr).bounding_box()
    rr.mouse.move(box["x"] + 100, box["y"] + 100)
    rr.keyboard.down("Control")
    rr.mouse.wheel(0, 200)
    rr.keyboard.up("Control")
    expect(rr.get_by_test_id("rr-zoom-level")).not_to_have_text("100%")
    assert int(rr.get_by_test_id("rr-zoom-level").inner_text().rstrip("%")) < 100


def test_drag_the_background_to_pan_without_selecting(rr):
    decode(rr, URL_RULE)
    node(rr, "aka.ms").click()                         # something selected: the drag must not clear it
    canvas(rr).evaluate("c => c.scrollTo(0, 0)")
    box = canvas(rr).bounding_box()
    rr.mouse.move(box["x"] + 300, box["y"] + 150)
    rr.mouse.down()
    rr.mouse.move(box["x"] + 100, box["y"] + 50, steps=6)
    rr.mouse.up()
    assert canvas(rr).evaluate("c => [c.scrollLeft, c.scrollTop]") == [200, 100]
    expect(rr.get_by_test_id("rr-text")).to_have_value("aka.ms")
    # a click that does not move still selects
    node(rr, "localhost").click()
    expect(rr.get_by_test_id("rr-text")).to_have_value("localhost")


def test_the_map_shows_for_a_big_diagram_and_moves_the_view(rr):
    expect(rr.get_by_test_id("rr-minimap")).to_be_hidden()         # the example fits
    decode(rr, URL_RULE)
    m = rr.get_by_test_id("rr-minimap")
    expect(m).to_be_visible()
    expect(m.locator("[data-testid=rr-node]")).to_have_count(0)    # a picture only
    b = m.locator("svg").bounding_box()
    rr.mouse.click(b["x"] + b["width"] / 2, b["y"] + b["height"] * 0.8)
    top = canvas(rr).evaluate("c => c.scrollTop")
    assert top > 0
    rr.wait_for_function("() => +document.querySelector('[data-testid=rr-minimap-view]').getAttribute('y') > 0")  # on the scroll event
    view = rr.get_by_test_id("rr-minimap-view").bounding_box()
    assert view["y"] > b["y"] + b["height"] * 0.5                 # the outline moved down with it
    rr.get_by_test_id("rr-map-on").uncheck()
    expect(m).to_be_hidden()


# --- comments from a verbose regex, shown over their pieces ------------------------------------------

def notes_by_piece(rr, source):
    return call(rr, """(() => { const r = RR.parse(args[0]), out = {};
        RR.walk(r.pattern.items, (n) => { if (n.note) out[n.name || n.text || n.type] = n.note; });
        out.START = r.pattern.startNote || null; out.END = r.pattern.endNote || null; return out; })()""", source)


def test_each_comment_goes_on_the_piece_its_line_starts(rr):
    assert notes_by_piece(rr, FORMAT_SPEC) == {
        "group": "Optional non-capturing group (fill and alignment)",   # (?: … opens on its line
        "fill": "Optional fill character (any character)",
        "align": "Alignment character",
        "alt": "Optional alternate form character (the hash symbol)",
        "width": "Optional width specifier, can be zero but not have leading zeros",
        "version_spec": "Optional version format specifier",
        "START": "Start of string", "END": "End of string",             # ^ and $ are the start and end of the diagram
    }                                                                   # ")?  # End of …": its group has a comment already


def test_a_comment_line_of_its_own_goes_on_the_next_piece(rr):
    assert notes_by_piece(rr, "# the prefix\nab-\n# then digits\n[0-9]+  # at least one\n") == {
        "ab-": "the prefix", "chars": "then digits\nat least one", "START": None, "END": None}


def test_a_closing_line_comment_goes_on_what_ends_there_if_it_has_none(rr):
    assert notes_by_piece(rr, "x(?:\n  ab\n)?  # optional ab\n") == {"ab": "optional ab", "START": None, "END": None}
    assert notes_by_piece(rr, "x(?:\n  ab\n  [0-9]\n)+  # repeated\n") == {"group": "repeated", "START": None, "END": None}


def test_text_on_different_lines_of_a_verbose_regex_stays_apart(rr):
    assert call(rr, "RR.parse(args[0]).pattern.items.map((n) => n.text)", "abc  # one\ndef  # two\n") == ["abc", "def"]
    assert call(rr, "RR.toRegex(RR.parse(args[0]).pattern)", "abc  # one\ndef  # two\n") == "abcdef"


def test_comments_are_drawn_over_their_pieces(rr):
    decode(rr, FORMAT_SPEC)
    notes = rr.get_by_test_id("rr-note")
    expect(notes).to_have_count(8)
    texts = [n.text_content() for n in notes.all()]
    assert "# Alignment character" in texts and "# Start of string" in texts and "# End of string" in texts
    # over its piece, not on it: the align comment is above the align group's frame, and within its width
    align = rr.locator("[data-testid=rr-note][data-for]").filter(has_text="Alignment character").bounding_box()
    frame = rr.get_by_test_id("rr-group").filter(has=rr.locator("text", has_text="saved as align")).locator("rect").first.bounding_box()
    assert align["y"] + align["height"] <= frame["y"]
    assert frame["x"] - 2 <= align["x"] and align["x"] + align["width"] <= frame["x"] + frame["width"] + 2


def test_a_comment_can_be_typed_changed_and_cleared_in_the_pane(rr):
    node(rr, "loc").click()
    box = rr.get_by_test_id("rr-note-input")
    expect(box).to_have_value("")
    box.fill("the location")
    expect(rr.get_by_test_id("rr-note")).to_have_text(["# the location"])
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"                    # a comment does not change the regex
    rr.reload()
    rr.wait_for_selector("body[data-ready=true]")
    expect(rr.get_by_test_id("rr-note")).to_have_text(["# the location"])  # kept with the pattern
    node(rr, "loc").click()
    expect(rr.get_by_test_id("rr-note-input")).to_have_value("the location")
    rr.get_by_test_id("rr-note-input").fill("")
    expect(rr.get_by_test_id("rr-note")).to_have_count(0)


# --- About & help --------------------------------------------------------------------------------

def test_help_shows_the_author_and_why(rr):
    help_ = rr.get_by_test_id("rr-help")
    b, w = help_.bounding_box(), rr.viewport_size["width"]
    assert b["x"] + b["width"] > w - 40 and b["y"] < 40                  # top right
    help_.click()
    about = rr.get_by_test_id("rr-about")
    expect(about).to_be_visible()
    expect(rr.get_by_test_id("rr-about-author")).to_have_text("Ian Smallshire")
    expect(rr.get_by_test_id("rr-about-why")).to_contain_text("see the structure of a complex regex")
    expect(rr.get_by_test_id("rr-about-why")).to_contain_text("give a list of example strings and build the framework of a regex")
    expect(rr.get_by_test_id("rr-about-origin")).to_contain_text("AzureAnon")
    expect(rr.get_by_test_id("rr-about-repo")).to_have_attribute("href", "https://github.com/IanSmallshire/regex-railroad")
    rr.get_by_test_id("rr-about-close").click()
    expect(about).to_be_hidden()


def test_help_closes_with_escape_and_keys_do_not_reach_the_diagram(rr):
    node(rr, "loc").click()
    rr.locator("body").click(position={"x": 5, "y": 5})                 # off the text box, the piece stays selected
    rr.get_by_test_id("rr-help").click()
    rr.keyboard.press("Delete")                                         # not the selected piece behind the dialog
    assert regex(rr) == "^loc-(?:abc|def)-[a-z]{4}$"
    rr.keyboard.press("Escape")
    expect(rr.get_by_test_id("rr-about")).to_be_hidden()


# --- examples and Try your own with capture groups: a table --------------------------------------------

def capture_rows(rr, testid):
    return rr.get_by_test_id(testid).locator("tbody tr").evaluate_all(
        "rows => rows.map((r) => Array.from(r.querySelectorAll('[data-testid=rr-example], .rr-cap-value, [data-testid=rr-capture]'))"
        ".map((c) => c.dataset.value ?? c.textContent))")   # the value itself ("" for an empty one, shown as "(empty)")


def test_examples_with_capture_groups_are_a_table_of_what_each_group_captured(rr):
    decode(rr, FORMAT_SPEC)
    table = rr.get_by_test_id("rr-examples-table")
    expect(table).to_be_visible()
    # the (?: … )? round fill and align captures nothing: it has no number
    expect(table.get_by_test_id("rr-capture-head")).to_have_text(["group", "\\1 fill", "\\2 align", "\\3 alt", "\\4 width", "\\5 version_spec"])
    rr.get_by_test_id("rr-plain-cols").uncheck()
    expect(table.get_by_test_id("rr-capture-head")).to_have_text(["\\1 fill", "\\2 align", "\\3 alt", "\\4 width", "\\5 version_spec"])
    rows = capture_rows(rr, "rr-examples-table")
    assert len(rows) == 8
    for value, *groups in rows:
        m = re.fullmatch(FORMAT_SPEC, value, re.X | re.S)
        assert m, value
        for want, got in zip(m.groups(), groups):
            if want is None:
                assert got == "–", value
            elif want == "":   # an optional group that matched nothing: JavaScript leaves it out, Python gives ""
                assert got in ("(empty)", "–"), value
            else:
                assert got == want, value


def test_without_capture_groups_the_examples_stay_a_list(rr):
    expect(rr.get_by_test_id("rr-examples-table")).to_have_count(0)
    expect(rr.get_by_test_id("rr-example")).to_have_count(8)


def test_the_patterns_capture_name_is_the_first_column(rr):
    rr.get_by_test_id("rr-name").fill("location")
    expect(rr.get_by_test_id("rr-examples-table").get_by_test_id("rr-capture-head")).to_have_text(["location"])
    for value, whole in capture_rows(rr, "rr-examples-table"):
        assert value == whole                                            # all of the match


def test_numbered_groups_are_columns_too(rr):
    decode(rr, r"""(["'])(\w+)\1""")
    expect(rr.get_by_test_id("rr-examples-table").get_by_test_id("rr-capture-head")).to_have_text(["\\1", "\\2"])
    for value, quote, word in capture_rows(rr, "rr-examples-table"):
        assert value == f"{quote}{word}{quote}"


def test_try_your_own_with_capture_groups_is_a_table(rr):
    decode(rr, r"^(?<app>[a-z]+)-(?<env>dev|prd)(?:-(?<n>[0-9]{2}))?$")
    rr.get_by_test_id("rr-tab-try").click()
    rr.get_by_test_id("rr-try").fill("web-dev-01\napi-prd\nweb-test")
    results = rr.get_by_test_id("rr-try-result")
    expect(results).to_have_count(3)
    assert [r.get_attribute("class") for r in results.all()] == ["rr-yes", "rr-yes", "rr-no"]
    assert capture_rows(rr, "rr-try-table") == [
        ["web-dev-01", "web", "dev", "-01", "01"],                       # the (?:-…)? group, then n inside it
        ["api-prd", "api", "prd", "–", "–"],                             # the optional group took no part
        ["web-test", "–", "–", "–", "–"]]                                # no match


# --- version and the Download page button ----------------------------------------------------------

def test_the_version_is_shown_and_matches_the_project(rr):
    import tomllib
    version = tomllib.loads((Path(__file__).resolve().parents[1] / "pyproject.toml").read_text())["project"]["version"]
    assert call(rr, "RR.VERSION") == version
    expect(rr.get_by_test_id("rr-version")).to_have_text(f"v{version}")
    rr.get_by_test_id("rr-help").click()
    expect(rr.get_by_test_id("rr-about-version")).to_have_text(f"v{version}")


def test_no_download_button_from_a_file(rr):
    expect(rr.get_by_test_id("rr-download")).to_be_hidden()


@pytest.fixture
def served():
    """The page served over http on a free local port."""
    import functools
    import http.server
    import threading
    root = Path(__file__).resolve().parents[1]
    handler = functools.partial(type("Quiet", (http.server.SimpleHTTPRequestHandler,), {"log_message": lambda *a: None}),
                                directory=str(root))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_address[1]}/index.html"
    server.shutdown()


def test_download_page_saves_one_working_html_file(page, served, tmp_path):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(served)
    page.wait_for_selector("body[data-ready=true]")
    button = page.get_by_test_id("rr-download")
    expect(button).to_be_visible()
    with page.expect_download() as info:
        button.click()
    download = info.value
    version = page.evaluate("RR.VERSION")
    assert download.suggested_filename == f"regex-railroad-v{version}.html"
    saved = tmp_path / download.suggested_filename
    download.save_as(saved)
    # the file on its own: everything is in it, it works offline, with no download button (it is already saved)
    page.goto(saved.as_uri())
    page.wait_for_selector("body[data-ready=true]")
    assert page.evaluate("""() => [document.querySelectorAll('link[rel=stylesheet], script[src]').length,
        document.querySelectorAll('script').length, document.querySelectorAll('style').length]""") == [0, 2, 1]
    expect(page.get_by_test_id("rr-version")).to_have_text(f"v{version}")
    expect(page.get_by_test_id("rr-download")).to_be_hidden()
    page.get_by_test_id("rr-input").fill(r"^(?<app>[a-z]+)-(?<env>dev|prd)$")
    page.get_by_test_id("rr-explain-go").click()
    assert page.get_by_test_id("rr-regex").inner_text() == "^(?<app>[a-z]+)-(?<env>(?:dev|prd))$"
    expect(page.get_by_test_id("rr-examples-table")).to_be_visible()
    assert errors == []


def test_the_page_has_a_favicon_inside_it(rr):
    href = rr.locator("link[rel=icon]").get_attribute("href")
    assert href.startswith("data:image/svg+xml,")                         # no separate file: the download keeps it
    size = rr.evaluate("""href => new Promise((ok) => { const i = new Image(); i.onload = () => ok([i.naturalWidth, i.naturalHeight]);
        i.onerror = () => ok(null); i.src = href; })""", href)
    assert size and size[0] > 0


def test_a_larger_icon_is_at_the_top_left(rr):
    logo = rr.get_by_test_id("rr-logo")
    assert logo.get_attribute("src") == rr.locator("link[rel=icon]").get_attribute("href")   # the favicon itself
    assert logo.evaluate("i => i.complete && i.naturalWidth > 0")
    b, title = logo.bounding_box(), rr.locator(".rr-header h1").bounding_box()
    assert b["x"] < 40 and b["y"] < 40 and b["width"] >= 40                 # top left, bigger than a favicon
    assert b["x"] + b["width"] <= title["x"]                                # before the title


# --- same text again: pick the group; every group in the table --------------------------------------------

def test_same_text_again_asks_which_group_listing_all_groups_in_order(rr):
    decode(rr, r"(?:a[0-9])?-(?<second>b)-(?:c[0-9])+")
    rr.get_by_test_id("rr-plus").last.click()
    rr.get_by_test_id("rr-insert-ref").click()
    choices = rr.get_by_test_id("rr-ref-choice")
    # in the order they are defined, by number then name; groups that capture nothing are offered too
    expect(choices.locator("strong")).to_have_text(["group (captures nothing yet)", "group 1 “second”", "group (captures nothing yet)"])
    choices.nth(2).click()                                            # it now captures: group 2
    assert regex(rr) == r"(?:a[0-9])?-(?<second>b)-(c[0-9])+\2"


def test_picking_a_group_that_captures_nothing_makes_it_capture(rr):
    decode(rr, r"x(?:a[0-9])+y")
    rr.get_by_test_id("rr-plus").last.click()
    rr.get_by_test_id("rr-insert-ref").click()
    rr.get_by_test_id("rr-ref-choice").first.click()
    assert regex(rr) == r"x(a[0-9])+y\1"
    rr.locator("#rr-undo").click()                                    # one step: the capture and the reference
    assert regex(rr) == r"x(?:a[0-9])+y"


def test_same_text_again_is_offered_once_there_is_any_group(rr):
    rr.get_by_test_id("rr-plus").last.click()
    expect(rr.get_by_test_id("rr-insert-ref")).to_have_count(0)       # the example has no group
    rr.keyboard.press("Escape")
    decode(rr, r"x(?:a[0-9])+y")
    rr.get_by_test_id("rr-plus").last.click()
    expect(rr.get_by_test_id("rr-insert-ref")).to_have_count(1)


def test_the_reference_editor_lists_every_group_and_can_move_it(rr):
    decode(rr, r"(a)(?:b[0-9])?\1")
    rr.locator("[data-type=ref]").click()
    sel = rr.get_by_test_id("rr-ref-to")
    expect(sel.locator("option")).to_have_count(2)
    sel.select_option(index=1)                                        # the (?:b[0-9])? group: it now captures
    assert regex(rr) == r"(a)(b[0-9])?\2"


def test_the_table_has_a_column_for_groups_that_capture_nothing(rr):
    decode(rr, r"^(?<app>[a-z]+)(?:-[0-9]{2})?$")
    rows = capture_rows(rr, "rr-examples-table")
    heads = rr.get_by_test_id("rr-examples-table").get_by_test_id("rr-capture-head")
    expect(heads).to_have_text(["\\1 app", "group"])
    for value, app, rest in rows:
        assert value == app + ("" if rest == "–" else rest)
        assert rest == "–" or re.fullmatch(r"-[0-9]{2}", rest)


# --- the verbose form: sections with comments ------------------------------------------------------------

@pytest.mark.parametrize("source", [FORMAT_SPEC, URL_RULE, r"""(?<![\w-])["']?(?:subnet[_-]?name)["']?\s*(?:=>|=|:)\s*(["'])(?<subnet>[^"'\n]+)\1""",
                                    "^loc-(?:abc|def)-[a-z]{4}$", r"^a b#c\s(?:x y|z)+?$"])
def test_the_verbose_form_reads_back_as_the_same_regex(rr, source):
    back = call(rr, """(() => { const p = RR.parse(args[0]).pattern, v = RR.toVerbose(p), q = RR.parse(v).pattern;
        return [RR.toRegex(p), RR.toRegex(q), RR.toVerbose(q) === v]; })()""", source)
    assert back[0] == back[1] and back[2]


def test_the_verbose_form_works_in_python(rr):
    verbose = call(rr, "RR.toVerbose(RR.parse(args[0]).pattern)", FORMAT_SPEC)
    py = re.compile(re.sub(r"\(\?<(?=[A-Za-z_])", "(?P<", verbose), re.X)
    m = py.fullmatch("*>#08xyz")
    assert m and m.groupdict() == {"fill": "*", "align": ">", "alt": "#", "width": "0", "version_spec": "8xyz"}


def test_the_verbose_form_has_a_comment_for_each_section(rr):
    subnet = r"""(?<![\w-])["']?(?:subnet[_-]?name)["']?\s*(?:=>|=|:)\s*(["'])(?<subnet>[^"'\n]+)\1"""
    verbose = call(rr, "RR.toVerbose(RR.parse(args[0]).pattern)", subnet)
    body = [l for l in verbose.splitlines() if l and not l.startswith("#")]
    assert len(body) == 12                                               # one line per piece of the diagram
    assert all(re.search(r"\s# \S", l) for l in body)
    assert any(l.startswith(r"\1") and "the same text as group 1 matched" in l for l in body)


def test_a_pieces_own_comment_is_used_and_auto_comments_are_not_read_back(rr):
    verbose = call(rr, "RR.toVerbose(RR.parse(args[0]).pattern)", FORMAT_SPEC)
    assert "# Alignment character" in verbose and "# Start of string" in verbose
    assert notes_by_piece(rr, "^(?:ab|cd)[0-9]+$") == notes_by_piece(rr, call(rr, "RR.toVerbose(RR.parse(args[0]).pattern)", "^(?:ab|cd)[0-9]+$"))


def test_the_verbose_form_is_shown_under_the_regex_and_can_be_opened_wide(rr):
    decode(rr, FORMAT_SPEC)
    box = rr.get_by_test_id("rr-verbose")
    expect(box).to_contain_text("(?<align>[<>=\\^])")
    expect(box.locator(".rr-vcomment").first).to_be_visible()
    expect(box).to_contain_text("# Alignment character")
    rr.get_by_test_id("rr-open-verbose").click()
    dialog = rr.get_by_test_id("rr-verbose-dialog")
    expect(dialog).to_be_visible()
    assert rr.get_by_test_id("rr-verbose-full").text_content() == box.text_content()
    rr.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    rr.get_by_test_id("rr-group-tab").filter(has_text="saved as alt").click()   # it follows the diagram
    rr.get_by_test_id("rr-group-name").fill("hash")
    expect(box).to_contain_text("(?<hash>\\#)?")


def test_a_wrapped_group_leaves_from_its_last_row_not_back_at_the_top(rr):
    rr.set_viewport_size({"width": 1400, "height": 900})
    decode(rr, r"x(?<id>alpha\d-bravo\d-charlie\d-delta\d-echo\d-foxtrot\d-golf\d-hotel\d-india\d-juliet\d)after")
    expect(rr.get_by_test_id("rr-inner-wrap").first).to_be_attached()
    expect(rr.get_by_test_id("rr-inner-rise")).to_have_count(0)          # no climb back to the first row
    group = rr.get_by_test_id("rr-group").locator("rect").first.bounding_box()
    after = node(rr, "after").bounding_box()
    assert after["y"] > group["y"] + group["height"] * 0.5               # what follows comes after its last row


def test_a_wrapped_group_that_repeats_still_climbs_back(rr):
    rr.set_viewport_size({"width": 1400, "height": 900})
    decode(rr, r"x(?:alpha\d-bravo\d-charlie\d-delta\d-echo\d-foxtrot\d-golf\d-hotel\d-india\d-juliet\d)+after")
    expect(rr.get_by_test_id("rr-inner-rise")).to_have_count(1)          # its loop needs both ends level


# --- export as SVG -------------------------------------------------------------------------------------------

def test_the_diagram_exports_as_one_standalone_svg(rr, tmp_path):
    decode(rr, FORMAT_SPEC)
    rr.get_by_test_id("rr-svg-open").click()
    expect(rr.get_by_test_id("rr-svg-summary")).to_contain_text("one page")
    with rr.expect_download() as d:
        rr.get_by_test_id("rr-svg-go").click()
    path = tmp_path / d.value.suggested_filename
    d.value.save_as(path)
    assert path.suffix == ".svg"
    text = path.read_text()
    assert text.startswith("<?xml") and 'xmlns="http://www.w3.org/2000/svg"' in text
    assert "align" in text and "any character" in text and "rr-plus" not in text and "+ option" not in text and "data-testid" not in text
    import xml.etree.ElementTree as ET
    root = ET.fromstring(text)                                           # well-formed
    assert int(root.get("width")) <= 1100
    assert "stroke:" in root.find(".//{http://www.w3.org/2000/svg}path").get("style")   # styles go with it


def test_the_svg_export_wraps_to_the_width_and_splits_into_pages(rr):
    decode(rr, URL_RULE)
    one = rr.evaluate("RR.ui.exportSvg(900, 0)")
    pages = rr.evaluate("RR.ui.exportSvg(900, 1200)")
    assert len(one["pages"]) == 1 and one["width"] <= 900
    assert len(pages["pages"]) >= -(-one["height"] // 1200) > 1
    heights = [int(re.search(r'<svg[^>]* height="(\d+)"', p).group(1)) for p in pages["pages"]]
    widths = {int(re.search(r'<svg[^>]* width="(\d+)"', p).group(1)) for p in pages["pages"]}
    assert all(h <= 1201 for h in heights) and sum(heights) >= one["height"] - len(heights) and widths == {one["width"]}
    rr.get_by_test_id("rr-svg-open").click()
    rr.get_by_test_id("rr-svg-width").fill("900")
    rr.get_by_test_id("rr-svg-page").fill("1200")
    expect(rr.get_by_test_id("rr-svg-summary")).to_contain_text(f"{len(pages['pages'])} pages")


# --- dist: the built single file ------------------------------------------------------------------------------

def test_dist_is_built_from_the_current_sources():
    import subprocess, sys
    root = Path(__file__).resolve().parent.parent
    r = subprocess.run([sys.executable, str(root / "build.py"), "--check"], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + " (run: python3 build.py)"


def test_dist_works_on_its_own(page):
    root = Path(__file__).resolve().parent.parent
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*.css", lambda r: r.abort()); page.route("**/*.js", lambda r: r.abort())   # nothing fetched beside it
    page.goto((root / "dist" / "regex-railroad.html").as_uri())
    page.wait_for_selector("body[data-ready=true]")
    page.get_by_test_id("rr-input").fill("^ab[0-9]+$")
    page.get_by_test_id("rr-explain-go").click()
    expect(page.get_by_test_id("rr-diagram")).to_be_visible()
    assert not errors
    assert page.locator('link[rel=stylesheet], script[src]').count() == 0


# --- characters: colours by kind, convert a one of, merge a run ------------------------------------------------

@pytest.mark.parametrize("source, whole, choice", [
    (r"[a-z]{1,2}(?:6|65|7)[a-z]{1,2}", "[a-z0-9]{3,6}", "[0-9]{1,2}"),
    (r"[a-z]{2}[0-9]{2}", "[a-z0-9]{4}", None),
    (r"(?:ab|cd)", "[a-z]{2}", "[a-z]{2}"),
    (r"(?:a|)x+", "[a-z]+", "[a-z]?"),
    (r"(?:AB|c-1){2}", "[a-zA-Z0-9-]{4,6}", "[a-zA-Z0-9-]{4,6}"),
    (r"(?<n>a)b", None, None),
    (r"[^a]b", None, None),
    (r"(?=a)b", None, None),
])
def test_what_pieces_become_as_characters(rr, source, whole, choice):
    got = call(rr, """(() => { const p = RR.parse(args[0]).pattern, c = RR.toChars(p.items), o = p.items.find((n) => n.type === "choice");
        return [c && RR.toRegexBody([c]), o ? RR.toRegexBody([RR.toChars([o])]) : null]; })()""", source)
    assert got == [whole, choice]


def test_characters_are_coloured_by_kind(rr):
    decode(rr, r"[a-z][0-9][a-z0-9][A-Z]x[^a]")
    kinds = rr.get_by_test_id("rr-node").evaluate_all("ns => ns.map(n => [...n.classList].find(c => c.startsWith('rr-chars-')) || '')")
    assert kinds == ["rr-chars-letters", "rr-chars-digits", "rr-chars-mixed", "rr-chars-letters", "", ""]
    colours = rr.get_by_test_id("rr-node").evaluate_all("ns => ns.slice(0, 3).map(n => getComputedStyle(n.querySelector('rect')).stroke)")
    assert len(set(colours)) == 3


def test_a_one_of_converts_to_characters_from_its_edit_menu(rr):
    decode(rr, r"[a-z]{1,2}(?:6|65|7)[a-z]{1,2}")
    rr.get_by_test_id("rr-choice-edit").click()
    menu = rr.get_by_test_id("rr-choice-menu")
    expect(menu).to_contain_text("[0-9]{1,2}")
    rr.get_by_test_id("rr-choice-menu-chars").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("[a-z]{1,2}[0-9]{1,2}[a-z]{1,2}")
    expect(rr.get_by_test_id("rr-choice")).to_have_count(0)
    rr.locator("#rr-undo").click()
    expect(rr.get_by_test_id("rr-choice")).to_have_count(1)


def test_a_one_of_converts_to_characters_from_the_piece_pane(rr):
    decode(rr, r"x(?:ab|cd)y")
    rr.get_by_test_id("rr-choice").locator("text").first.click()
    expect(rr.get_by_test_id("rr-choice-to-chars-hint")).to_contain_text("[a-z]{2}")
    rr.get_by_test_id("rr-choice-to-chars").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("x[a-z]{2}y")


def test_a_one_of_that_cannot_be_characters_says_why(rr):
    decode(rr, r"(?:ab|[^c])")
    rr.get_by_test_id("rr-choice-edit").click()
    expect(rr.get_by_test_id("rr-choice-menu-chars")).to_be_disabled()


def test_adjacent_pieces_merge_into_characters(rr):
    decode(rr, r"[a-z]{2}[0-9]{2}x")
    node(rr, "a–z").click()
    node(rr, "0–9").click(modifiers=["Shift"])
    expect(rr.get_by_test_id("rr-merge-hint")).to_contain_text("[a-z0-9]{4}")
    rr.get_by_test_id("rr-merge-chars").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("[a-z0-9]{4}x")


def test_the_edit_button_is_not_exported(rr):
    decode(rr, r"(?:ab|cd)")
    assert all("edit ▾" not in p for p in rr.evaluate("RR.ui.exportSvg(1000, 0)")["pages"])


# --- options another option already covers ---------------------------------------------------------------------

COVERED = r"^(?:this-[a-z]{2}-[a-z0-9]{3,6}-fd-[0-9]{4}|this-jg-dit8-fd-7543|this-yj-5dug-fd-9467)$"


@pytest.mark.parametrize("source, covered", [
    (COVERED, [[1, [0]], [2, [0]]]),
    (r"(?:ab|ab|a[a-z])", [[0, [2]], [1, [0, 2]]]),
    (r"(?:abc|x+)", []),
    (r"(?:aa|a{2})", [[1, [0]]]),
    (r"(?:ab|cd)", []),
])
def test_which_options_another_option_covers(rr, source, covered):
    got = call(rr, """(() => { const c = []; RR.walk(RR.parse(args[0]).pattern.items, (n) => { if (n.type === "choice") c.push(n); });
        return RR.coveredOptions(c[0]).map((x) => [x.index, x.by]); })()""", source)
    assert got == covered


def test_covered_options_are_marked_and_can_be_removed(rr):
    decode(rr, COVERED)
    marks = rr.get_by_test_id("rr-covered")                             # checked without being asked
    expect(marks).to_have_count(2)
    assert "matched by option 1" in marks.first.locator("title").text_content()
    marks.first.click()
    rr.get_by_test_id("rr-covered-remove").click()
    expect(rr.get_by_test_id("rr-covered")).to_have_count(1)
    rr.get_by_test_id("rr-choice-edit").click()
    rr.get_by_test_id("rr-choice-menu-remove-covered").click()       # the last one: the one of goes
    expect(rr.get_by_test_id("rr-choice")).to_have_count(0)
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^this-[a-z]{2}-[a-z0-9]{3,6}-fd-[0-9]{4}$")
    rr.locator("#rr-undo").click()
    expect(rr.get_by_test_id("rr-choice")).to_have_count(1)


def test_the_piece_pane_notes_covered_options(rr):
    decode(rr, COVERED)
    rr.get_by_test_id("rr-choice").locator("text").first.click()
    notes = rr.get_by_test_id("rr-covered-note")
    expect(notes).to_have_count(2)
    expect(notes.first).to_contain_text("also matched by option 1")


# --- pulling out what options share --------------------------------------------------------------------------

SHARED = (r"^(?:this-[a-z]{2}-[a-z]{4}-fd-[0-9]{4}|this-[a-z]{2}-[a-z]{1,2}(?:6|65|7)[a-z]{1,2}-fd-[0-9]{4}"
          r"|this-jg-dit8-fd-7543|this-yj-5dug-fd-9467)$")


@pytest.mark.parametrize("source, indexes, expected", [
    (SHARED, None, r"this-(?:[a-z]{2}-[a-z]{4}-fd-[0-9]{4}|[a-z]{2}-[a-z]{1,2}(?:6|65|7)[a-z]{1,2}-fd-[0-9]{4}"
                   r"|jg-dit8-fd-7543|yj-5dug-fd-9467)"),
    (SHARED, [0, 1], r"(?:this-[a-z]{2}-(?:[a-z]{4}|[a-z]{1,2}(?:6|65|7)[a-z]{1,2})-fd-[0-9]{4}"
                     r"|this-jg-dit8-fd-7543|this-yj-5dug-fd-9467)"),
    (r"(?:abc|abd)", None, r"ab(?:c|d)"),
    (r"(?:ab|abc)", None, r"abc?"),                       # one is all shared: its part is "nothing"
    (r"(?:ab|cd)", None, None),
])
def test_pull_out_what_options_share(rr, source, indexes, expected):
    got = call(rr, """(() => { const c = []; RR.walk(RR.parse(args[0]).pattern.items, (n) => { if (n.type === "choice") c.push(n); });
        const r = RR.pullOutCommon(c[0], args[1]); return r && RR.toRegexBody([RR.make("choice", { options: r.options })]); })()""",
                source, indexes)
    assert got == expected


def test_the_options_that_share_the_most(rr):
    got = call(rr, """(() => { const c = []; RR.walk(RR.parse(args[0]).pattern.items, (n) => { if (n.type === "choice") c.push(n); });
        return RR.bestPullOut(c[0]); })()""", SHARED)
    assert got == [0, 1]


def test_pull_out_from_the_menu(rr):
    decode(rr, SHARED)
    rr.get_by_test_id("rr-choice-edit").first.click()
    some = rr.get_by_test_id("rr-pull-out-some")
    expect(some).to_contain_text("Pull out from options 1 and 2")
    expect(some).to_contain_text("this-[a-z]{2}-…-fd-[0-9]{4}")
    some.click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text(
        "^(?:this-[a-z]{2}-(?:[a-z]{4}|[a-z]{1,2}(?:6|65|7)[a-z]{1,2})-fd-[0-9]{4}|this-jg-dit8-fd-7543|this-yj-5dug-fd-9467)$")
    rr.locator("#rr-undo").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text(SHARED)


def test_pulling_out_from_all_options_unwraps_the_one_of(rr):
    decode(rr, "^x(?:abc|abd)$")
    rr.get_by_test_id("rr-choice-edit").first.click()
    expect(rr.get_by_test_id("rr-pull-out-some")).to_have_count(0)     # the best options are all of them
    rr.get_by_test_id("rr-pull-out").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^xab(?:c|d)$")


def test_a_repeated_one_of_becomes_a_group(rr):
    decode(rr, "^(?:abc|abd)+$")
    rr.get_by_test_id("rr-choice-edit").first.click()
    rr.get_by_test_id("rr-pull-out").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^(?:ab(?:c|d))+$")


def test_nothing_in_common_to_pull_out(rr):
    decode(rr, "^(?:ab|cd)$")
    rr.get_by_test_id("rr-choice-edit").click()
    expect(rr.get_by_test_id("rr-pull-out")).to_be_disabled()
    expect(rr.get_by_test_id("rr-pull-out")).to_contain_text("No common start/end")


def test_pull_out_from_the_piece_pane_and_right_click(rr):
    decode(rr, "^(?:abc|abd)$")
    rr.get_by_test_id("rr-choice").locator("text").first.click(button="right")
    expect(rr.get_by_test_id("rr-context-menu").get_by_test_id("rr-pull-out")).to_be_enabled()
    rr.keyboard.press("Escape")
    rr.get_by_test_id("rr-choice").locator("text").first.click()
    rr.get_by_test_id("rr-pull-out-button").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^ab(?:c|d)$")


# --- naming a group on the diagram, icons in the right-click menu ------------------------------------------

def test_name_a_group_on_the_diagram(rr):
    decode(rr, "^(?:a[0-9])+$")
    rr.get_by_test_id("rr-group-name-btn").click()
    box = rr.get_by_test_id("rr-name-input")
    expect(box).to_be_focused()
    box.fill("9x")
    box.press("Enter")
    expect(rr.get_by_test_id("rr-name-error")).to_be_visible()      # not a valid name: nothing changes
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^(?:a[0-9])+$")
    box.fill("code")
    box.press("Enter")
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^(?<code>a[0-9])+$")
    expect(rr.get_by_test_id("rr-group-name-btn")).to_contain_text("rename")
    rr.get_by_test_id("rr-group-name-btn").click()
    rr.get_by_test_id("rr-name-remove").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^(?:a[0-9])+$")
    rr.locator("#rr-undo").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^(?<code>a[0-9])+$")


def test_name_a_group_from_the_right_click_menu(rr):
    decode(rr, "^x(?:a[0-9])+$")
    rr.get_by_test_id("rr-group").locator("rect").first.click(button="right", position={"x": 6, "y": 30})
    rr.get_by_test_id("rr-ctx-name").click()
    rr.get_by_test_id("rr-name-input").fill("pair")
    rr.get_by_test_id("rr-name-save").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^x(?<pair>a[0-9])+$")


def test_a_check_has_no_name_button(rr):
    decode(rr, "^(?=ab)a$")
    expect(rr.get_by_test_id("rr-group-name-btn")).to_have_count(0)


def test_the_right_click_menu_shows_small_examples(rr):
    decode(rr, "loc-01x")
    node(rr, "loc-01x").click(button="right")
    menu = rr.get_by_test_id("rr-context-menu")
    expect(menu.get_by_test_id("rr-ctx-split").locator(".rr-menu-icon .rr-mini")).to_have_count(4)
    expect(menu.get_by_test_id("rr-ctx-delete").locator(".rr-menu-icon")).to_have_count(1)
    for b in menu.locator("button").all():                                # every item has its example
        expect(b.locator(".rr-menu-icon")).to_have_count(1)


# --- characters: optional, and stepping how many times in the diagram ------------------------------------

def test_make_characters_optional(rr):
    decode(rr, "^x[a-z]{4}$")
    node(rr, "a–z").click()
    rr.get_by_test_id("rr-chars-optional").check()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^x(?:[a-z]{4})?$")
    expect(rr.get_by_test_id("rr-chars-optional")).to_be_checked()     # still the characters in the pane
    rr.get_by_test_id("rr-chars-optional").uncheck()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^x[a-z]{4}$")


def test_make_characters_optional_from_the_menu(rr):
    decode(rr, "^x[a-z]{4}$")
    node(rr, "a–z").click(button="right")
    expect(rr.get_by_test_id("rr-ctx-once")).to_have_count(0)             # not "just once": that would be one character
    rr.get_by_test_id("rr-ctx-optional").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^x(?:[a-z]{4})?$")
    node(rr, "a–z").click(button="right")
    expect(rr.get_by_test_id("rr-ctx-optional")).to_contain_text("Not optional")
    rr.get_by_test_id("rr-ctx-optional").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^x[a-z]{4}$")


def test_how_many_characters_from_the_right_click_menu(rr):
    decode(rr, "^x[a-z]{4}$")
    node(rr, "a–z").click(button="right")
    expect(rr.get_by_test_id("rr-ctx-times-exactly")).to_be_disabled()   # what it is now
    rr.get_by_test_id("rr-ctx-times-between").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^x[a-z]{4,6}$")
    expect(rr.get_by_test_id("rr-step-value-max")).to_have_text("6")      # picked: step it in the diagram
    node(rr, "a–z").click(button="right")
    rr.get_by_test_id("rr-ctx-times-atleast").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^x[a-z]{4,}$")
    node(rr, "a–z").click(button="right")
    rr.get_by_test_id("rr-ctx-times-exactly").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^x[a-z]{4}$")


def test_step_how_many_times_in_the_diagram(rr):
    decode(rr, "^[a-z]{4}$")
    expect(rr.get_by_test_id("rr-repeat-steps")).to_have_count(0)
    rr.get_by_test_id("rr-repeat").click()                                # picks the piece: − / + appear
    rr.get_by_test_id("rr-step-up-count").click()
    rr.get_by_test_id("rr-step-up-count").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^[a-z]{6}$")
    expect(rr.get_by_test_id("rr-step-value-count")).to_have_text("6")
    rr.get_by_test_id("rr-step-down-count").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^[a-z]{5}$")
    rr.locator("#rr-undo").click()                                       # quick clicks: one undo step
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^[a-z]{4}$")


def test_step_a_range_in_the_diagram(rr):
    decode(rr, "^[a-z]{1,2}$")
    node(rr, "a–z").click()
    rr.get_by_test_id("rr-step-up-max").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^[a-z]{1,3}$")
    rr.get_by_test_id("rr-step-up-min").click()
    rr.get_by_test_id("rr-step-up-min").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("^[a-z]{3}$")      # the same both ends: exactly 3


def test_the_text_buttons_show_small_examples(rr):
    decode(rr, "loc-01")
    node(rr, "loc-01").click()
    for testid, name in [("rr-split-cursor", "Split at cursor"), ("rr-split-parts", "Split into parts"), ("rr-to-chars", "Convert to characters")]:
        b = rr.get_by_test_id(testid)
        expect(b).to_have_attribute("aria-label", name)
        assert b.locator(".rr-mini").count() >= 2
    expect(rr.get_by_role("button", name="Convert to characters")).to_be_enabled()


@pytest.mark.parametrize("source, merged", [("ab(?:c){2}", "abcc"), ("x(?:y){3}z", "xyyyz"), ("ab[0-9]", None), ("abc+", None)])
def test_what_text_pieces_merge_into(rr, source, merged):
    got = call(rr, "(() => { const t = RR.mergeText(RR.parse(args[0]).pattern.items); return t && t.text; })()", source)
    assert got == merged


def test_adjacent_text_merges_into_one_text(rr):
    decode(rr, "loc-01x")
    node(rr, "loc-01x").click()
    rr.get_by_test_id("rr-split-parts").click()
    node(rr, "loc").click()
    node(rr, "01").click(modifiers=["Shift"])
    expect(rr.get_by_test_id("rr-merge-text-hint")).to_contain_text("loc-01")
    b = rr.get_by_test_id("rr-merge-text")
    expect(b).to_have_attribute("aria-label", "Merge into text")
    assert b.locator(".rr-mini").count() >= 3
    b.click()
    assert rr.get_by_test_id("rr-node").evaluate_all("ns => ns.map(n => n.querySelector('text').textContent)") == ["loc-01", "x"]


def test_merge_into_text_is_off_for_characters(rr):
    decode(rr, "[a-z]{2}[0-9]{2}")
    node(rr, "a–z").click()
    node(rr, "0–9").click(modifiers=["Shift"])
    expect(rr.get_by_test_id("rr-merge-text")).to_be_disabled()
    expect(rr.get_by_test_id("rr-merge-chars")).to_be_enabled()


# --- the action icons and the right-click menu ------------------------------------------------------------------

def test_group_merge_and_delete_are_stacked_icons_in_the_action_row(rr):
    decode(rr, "loc-01")
    node(rr, "loc-01").click()
    rr.get_by_test_id("rr-split-parts").click()
    node(rr, "loc").click()
    node(rr, "01").click(modifiers=["Shift"])
    row = rr.locator(".rr-actions")
    for testid in ["rr-group-them", "rr-merge-text", "rr-merge-chars", "rr-delete"]:
        b = row.get_by_test_id(testid)
        expect(b).to_have_class(re.compile("rr-icon-stack"))
        expect(b.locator(".rr-mini-down")).to_have_count(1)


def test_right_click_a_piece_for_its_menu(rr):
    decode(rr, "loc-01x")
    node(rr, "loc-01x").click(button="right")
    menu = rr.get_by_test_id("rr-context-menu")
    expect(menu).to_be_visible()
    expect(rr.get_by_test_id("rr-text")).to_have_value("loc-01x")        # it is selected too
    rr.get_by_test_id("rr-ctx-optional").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("(?:loc-01x)?")
    node(rr, "loc-01x").click(button="right")
    rr.get_by_test_id("rr-ctx-chars").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("[a-z0-9-]{0,7}")


def test_right_click_a_run_offers_merging(rr):
    decode(rr, "[a-z]{2}[0-9]{2}x")
    node(rr, "a–z").click()
    node(rr, "0–9").click(modifiers=["Shift"])
    node(rr, "0–9").click(button="right")
    expect(rr.get_by_test_id("rr-ctx-merge-text")).to_be_disabled()
    rr.get_by_test_id("rr-ctx-merge-chars").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("[a-z0-9]{4}x")


def test_right_click_a_one_of_frame(rr):
    decode(rr, r"x(?:ab|cd)")
    rr.get_by_test_id("rr-choice").locator("rect").first.click(button="right", position={"x": 6, "y": 30})
    expect(rr.get_by_test_id("rr-context-menu")).to_contain_text("One of")
    rr.get_by_test_id("rr-ctx-chars").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("x[a-z]{2}")


def test_move_buttons_are_icons(rr):
    decode(rr, "loc-01")
    node(rr, "loc-01").click()
    rr.get_by_test_id("rr-split-parts").click()
    node(rr, "-").click()
    left, right = rr.get_by_test_id("rr-move-left"), rr.get_by_test_id("rr-move-right")
    expect(left).to_have_attribute("aria-label", "Move left")
    expect(left.locator(".rr-mini-sel")).to_have_count(2)                # the moving piece, before and after
    expect(left.locator(".rr-mini-down")).to_have_text("↙")
    expect(right.locator(".rr-mini-down")).to_have_text("↘")
    left.click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("-loc01")
    expect(rr.get_by_test_id("rr-move-left")).to_be_disabled()           # first now
    rr.get_by_test_id("rr-move-right").click()
    expect(rr.get_by_test_id("rr-regex")).to_have_text("loc-01")


def test_covered_options_are_checked_again_after_each_change(rr):
    decode(rr, r"(?:ab|a[a-z]|xy)")
    marks = rr.get_by_test_id("rr-covered")
    expect(marks).to_have_count(1)                                      # ab: a[a-z] matches it
    node(rr, "a–z").click()
    rr.get_by_test_id("rr-lower").uncheck(); rr.get_by_test_id("rr-digits").check()
    expect(marks).to_have_count(0)                                      # a[0-9] does not
    node(rr, "xy").click()
    rr.get_by_test_id("rr-text").fill("a7")
    expect(marks).to_have_count(1)                                      # a7: a[0-9] does
    rr.get_by_test_id("rr-choice-edit").click()
    expect(rr.get_by_test_id("rr-choice-menu-remove-covered")).to_contain_text("Remove the 1 covered option")


def test_help_links_to_the_online_page(rr):
    rr.locator("#rr-help").click()
    link = rr.get_by_test_id("rr-about-online")
    expect(link).to_be_visible()
    expect(link).to_have_attribute("href", "https://iansmallshire.github.io/regex-railroad/")
