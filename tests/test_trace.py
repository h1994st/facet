"""The step-by-step trace player on the components page."""

import json

import pytest
from checks import PALETTES, contrast_in_place, focus_ring, no_hscroll

FACET = "import('/dist/js/facet.js')"
TRACE = "#demo-trace"
NEXT = f"{TRACE} .f-trace__controls button:nth-child(2)"
ROW_A = f"{TRACE} .f-trace__row:has(.f-trace__label:text-is('0x2000'))"

DATA = {
    "sections": [{"title": "行", "rows": [{"key": "a", "label": "0x10", "value": "0"}]}],
    "phases": [
        {"label": "写入", "steps": [{"title": "开始"}, {"title": "写", "set": {"a": ["1", "新"]}}]}
    ],
}


def open_page(page, site_url):
    page.goto(f"{site_url}/components.html")
    page.wait_for_selector(f"{TRACE} .f-trace__stage")
    return page


def add_trace(page, attr="", data=None, lang="en"):
    """Adds a trace with a fallback to the page and initializes it."""
    script = "" if data is None else f'<script type="application/json">{json.dumps(data)}</script>'
    html = f'<div id="extra" lang="{lang}" data-f-trace="{attr}"><p>Fallback</p>{script}</div>'
    page.evaluate(
        f"(h) => {{ document.querySelector('main').insertAdjacentHTML('beforeend', h);"
        f" return {FACET}.then((m) => {{ m.init(); }}); }}",
        html,
    )


def title(page, root=TRACE):
    return page.inner_text(f"{root} .f-trace__title")


def test_steps_add_up_and_go_back(page_factory, site_url):
    page = open_page(page_factory(), site_url)
    a = page.locator(ROW_A)
    assert "0x2010" in a.inner_text()
    page.click(NEXT)
    assert "is-read" in a.get_attribute("class") and "cursor" in a.inner_text()
    page.click(NEXT)
    assert "is-write" in a.get_attribute("class") and "0x2020" in a.inner_text()
    assert page.locator(f"{TRACE} .f-trace__node").count() == 3
    page.locator(NEXT).dispatch_event("click")  # the last step stays
    assert title(page) == "A now points past B"
    page.click(f"{TRACE} .f-trace__dot >> nth=0")
    assert title(page) == "Three nodes in a list" and "0x2010" in a.inner_text()
    assert page.locator(f"{TRACE} .f-trace__dot[aria-current]").count() == 1


def test_arrow_keys_work_only_inside_and_survive_the_ends(page_factory, site_url):
    page = open_page(page_factory(), site_url)
    page.keyboard.press("ArrowRight")
    assert title(page) == "Three nodes in a list"
    assert not focus_ring(page, NEXT).startswith("none")
    for _ in range(4):
        page.keyboard.press("ArrowRight")
    assert title(page) == "A now points past B"
    assert page.get_attribute(NEXT, "aria-disabled") == "true"
    page.keyboard.press("ArrowLeft")
    assert title(page) == "Walk to the node before B"


@pytest.mark.parametrize("width", [390, 860, 1280])
def test_one_column_with_the_steps_first_until_it_is_wide(page_factory, site_url, width):
    page = open_page(page_factory(width=width), site_url)
    side, memory = (
        page.locator(f"{TRACE} .f-trace__{part}").bounding_box() for part in ("side", "memory")
    )
    if side["width"] > page.locator(TRACE).bounding_box()["width"] * 0.9:
        assert side["y"] + side["height"] <= memory["y"]
        assert width < 1280
    else:
        assert memory["x"] + memory["width"] <= side["x"]
        assert width > 390
    no_hscroll(page)


def test_a_url_loads_the_data_and_chinese_gets_chinese_buttons(page_factory, site_url):
    page = page_factory(width=390, lang="zh")
    page.route("**/sample.json", lambda r: r.fulfill(json=DATA))
    open_page(page, site_url)
    add_trace(page, attr="sample.json", lang="zh-Hans")
    page.click("#extra button:has-text('下一步')")
    assert title(page, "#extra") == "写"
    assert "第 2 / 2 步" in page.inner_text("#extra .f-trace__count")
    no_hscroll(page)


def test_a_long_phase_wraps_its_buttons_on_phones(page_factory, site_url):
    page = open_page(page_factory(width=390), site_url)
    steps = [{"title": f"Step {i}"} for i in range(40)]
    add_trace(page, data={**DATA, "phases": [{"label": "Long", "steps": steps}]})
    page.wait_for_selector("#extra .f-trace__stage")
    root = page.locator("#extra").bounding_box()
    for box in (d.bounding_box() for d in page.locator("#extra .f-trace__dot").all()):
        assert box["width"] >= 20 and box["x"] + box["width"] <= root["x"] + root["width"] + 0.5
    no_hscroll(page)


@pytest.mark.parametrize(
    "attr, data",
    [
        ("missing.json", None),
        ("", None),
        ("", {"sections": []}),
        ("", {**DATA, "phases": [{"label": "x", "steps": [{"title": "t", "read": ["nope"]}]}]}),
    ],
)
def test_bad_data_keeps_the_fallback(page_factory, site_url, attr, data):
    page = open_page(page_factory(), site_url)
    with page.expect_console_message(lambda m: "facet trace: bad data" in m.text):
        add_trace(page, attr, data)
    assert page.inner_text("#extra") == "Fallback"


def test_init_twice_keeps_one_player_and_cleanup_restores_the_content(page_factory, site_url):
    page = open_page(page_factory(), site_url)
    page.evaluate(f"{FACET}.then((m) => {{ m.init(); m.init(); }})")
    assert page.locator(f"{TRACE} .f-trace__stage").count() == 1
    page.evaluate(f"{FACET}.then((m) => m.cleanup())")
    assert page.locator(f"{TRACE} .f-trace__stage").count() == 0
    assert page.inner_text(TRACE).strip() == "This step-by-step trace needs JavaScript."


def test_without_js_the_fallback_shows(page_factory, site_url):
    page = page_factory(js=False)
    page.goto(f"{site_url}/components.html")
    assert page.inner_text(TRACE).strip() == "This step-by-step trace needs JavaScript."


@pytest.mark.parametrize("palette", [None, *PALETTES])
@pytest.mark.parametrize("theme", ["dark", "light"])
def test_every_text_is_readable(page_factory, site_url, theme, palette):
    page = open_page(page_factory(theme=theme, palette=palette), site_url)
    page.click(f"{TRACE} .f-trace__dot >> nth=1")
    part = f"{TRACE} .f-trace__"
    for sel in [
        "row.is-read .f-trace__label",
        "row.is-read .f-trace__value",
        "row.is-read .f-trace__note",
        "tag",
        "section",
        "legend",
        "phase-label",
        "node small",
        "count",
        "title",
        "code b",
        "values dt",
        "values .is-changed",
        "panel p:last-child",
    ]:
        assert contrast_in_place(page, part + sel) >= 4.5, (theme, palette, sel)
    page.click(NEXT)
    for sel in ["row.is-write .f-trace__label", "row.is-write .f-trace__note", "aside"]:
        assert contrast_in_place(page, part + sel) >= 4.5, (theme, palette, sel)
