#!/usr/bin/env python3
"""Build dist/regex-railroad.html: the page as one file, the style sheet and scripts written into it.

The same as the page's Download button does. Usage: python3 build.py [--check]
(--check: exit 1 if dist/ is not what the sources build, without writing).
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist" / "regex-railroad.html"


def build() -> str:
    html = (ROOT / "index.html").read_text(encoding="utf-8")

    def inline(m: re.Match) -> str:
        css, js = m.group(1), m.group(2)
        text = (ROOT / (css or js)).read_text(encoding="utf-8")
        if css:
            return "<style>\n" + re.sub(r"</style", r"<\\/style", text, flags=re.I) + "\n</style>"
        return "<script>\n" + re.sub(r"</script", r"<\\/script", text, flags=re.I) + "\n</script>"

    return re.sub(r'<link rel="stylesheet" href="([^"]+)">|<script src="([^"]+)"></script>', inline, html)


def main() -> int:
    out = build()
    if "--check" in sys.argv:
        ok = DIST.exists() and DIST.read_text(encoding="utf-8") == out
        print("dist is up to date" if ok else "dist is out of date: run python3 build.py")
        return 0 if ok else 1
    DIST.parent.mkdir(exist_ok=True)
    DIST.write_text(out, encoding="utf-8")
    print(f"wrote {DIST.relative_to(ROOT)} ({len(out):,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
