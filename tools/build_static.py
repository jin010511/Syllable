"""Build docs/index.html — one file a judge can open, plus the sample audio.

The page is a single HTML file with the CSS, the scripts and the sample data
inlined, so it works from any static host and from a file:// double-click (the
sample button needs http, which is what the hosted copy is for).

    python3 tools/build_static.py
"""
from __future__ import annotations

import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"


def main() -> int:
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "styles.css").read_text(encoding="utf-8")

    html = html.replace('<link rel="stylesheet" href="styles.css" />', f"<style>\n{css}\n</style>")

    def inline(match: re.Match) -> str:
        src = match.group(1)
        body = (ROOT / src).read_text(encoding="utf-8")
        return f"<script>\n/* {src} */\n{body}\n</script>"

    html = re.sub(r'<script src="([^"]+)"></script>', inline, html)

    DOCS.mkdir(exist_ok=True)
    (DOCS / "index.html").write_text(html, encoding="utf-8")
    shutil.copy2(ROOT / "favicon.svg", DOCS / "favicon.svg")

    (DOCS / "assets").mkdir(exist_ok=True)
    shutil.copy2(ROOT / "assets" / "sample-clip.mp3", DOCS / "assets" / "sample-clip.mp3")

    size = (DOCS / "index.html").stat().st_size
    print(f"wrote docs/index.html ({size / 1024:.0f} KB) and docs/assets/sample-clip.mp3")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
