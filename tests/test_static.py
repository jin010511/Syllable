"""Static checks for the page itself.

These do not need a browser: they check that the page only reaches for files
that exist, that nothing is loaded from the network, and that the things a
keyboard or a screen reader needs are present.

    python3 -m pytest tests/test_static.py -q
"""
from __future__ import annotations

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / "index.html").read_text(encoding="utf-8")


def refs(pattern: str) -> list[str]:
    return re.findall(pattern, HTML)


def test_every_local_resource_exists():
    names = refs(r'(?:src|href)="([^"]+)"')
    for name in names:
        if name.startswith(("http://", "https://", "#", "mailto:")):
            continue
        assert (ROOT / name).is_file(), name


def test_nothing_is_loaded_from_the_network():
    assert not re.search(r'(?:src|href)="https?://', HTML), "the page must not call out to a server"
    assert "fetch('http" not in HTML


def test_scripts_appear_in_dependency_order():
    names = refs(r'<script src="([^"]+)"')
    order = [names.index(n) for n in ["src/vad.js", "src/align.js", "src/rules.js", "src/srt.js", "src/app.js"]]
    assert order == sorted(order)
    assert names.index("data/sample.js") < names.index("src/app.js")


def test_page_declares_a_language_and_a_viewport():
    assert re.search(r'<html lang="[a-z]{2}', HTML)
    assert 'name="viewport"' in HTML
    assert "width=device-width" in HTML


def test_inputs_have_labels():
    for field_id in ["script", "lang", "srt-text", "file"]:
        assert re.search(r'<label[^>]*for="%s"' % field_id, HTML), field_id


def test_buttons_have_a_name():
    for match in re.finditer(r"<button([^>]*)>(.*?)</button>", HTML, re.S):
        attrs, body = match.group(1), match.group(2)
        has_label = 'aria-label' in attrs
        has_text = bool(re.sub(r"<[^>]+>|\s", "", body))
        assert has_label or has_text, attrs


def test_the_skip_link_points_at_the_tool():
    assert re.search(r'<a class="skip" href="#work"', HTML)
    assert 'id="work"' in HTML


def test_sample_script_is_present_and_plausible():
    sample = (ROOT / "data" / "sample.js").read_text(encoding="utf-8")
    script = re.search(r"script:\s*'(.+?)'\s*\};", sample, re.S)
    assert script, "data/sample.js must carry the words of the sample take"
    words = re.sub(r"'|\s*\+\s*|\n", " ", script.group(1)).split()
    assert len(words) > 40


def test_sample_audio_ships_with_the_page():
    audio = ROOT / "assets" / "sample-clip.mp3"
    assert audio.is_file()
    assert 50_000 < audio.stat().st_size < 2_000_000


def test_css_defines_the_readability_colours_it_uses():
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    assert "--teal:" in css and "--amber:" in css and "--red:" in css


def test_no_placeholder_text_is_left_behind():
    for word in ["TODO", "FIXME", "lorem ipsum", "undefined"]:
        assert word.lower() not in HTML.lower()


def test_the_method_section_states_the_limits_it_uses():
    assert "42" in HTML and "20 cps" in HTML and "0.85 s" in HTML
    assert "Netflix" in HTML


def test_measurement_numbers_are_generated_not_typed():
    data = ROOT / "data" / "measurement.js"
    assert data.is_file()
    assert "window.MEASUREMENT" in data.read_text(encoding="utf-8")


def test_app_only_reaches_for_elements_it_looked_up():
    """Every el['x'] in app.js must be in its lookup list, or the page stops wiring."""
    app = (ROOT / "src" / "app.js").read_text(encoding="utf-8")
    listed = re.search(r"var el = \{\};\s*\[(.*?)\]\.forEach", app, re.S)
    assert listed, "the element lookup list moved"
    ids = set(re.findall(r"'([^']+)'", listed.group(1)))
    used = set(re.findall(r"el\['([^']+)'\]", app)) | set(re.findall(r"el\.([A-Za-z][\w-]*)", app))
    missing = used - ids
    assert not missing, f"app.js uses elements it never looked up: {sorted(missing)}"
    for name in ids:
        assert f'id="{name}"' in HTML, name
    # A hyphen in a property access (el.srt-text) is a subtraction, not a lookup.
    hyphenated = re.findall(r"el\.[A-Za-z]+-[A-Za-z]", app)
    assert not hyphenated, f"write el['name'] instead of el.name-with-dash: {hyphenated}"

