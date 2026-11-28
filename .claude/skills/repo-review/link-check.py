"""Report broken relative links and anchors in tracked Markdown files.

Usage: python3 -I .claude/skills/repo-review/link-check.py <repo root>
"""
import os
import re
import subprocess
import sys
from urllib.parse import unquote

if len(sys.argv) != 2:
    sys.exit(__doc__.strip())
root = sys.argv[1]
listed = subprocess.run(["git", "-C", root, "ls-files", "-z", "*.md"], capture_output=True, text=True, check=True)
files = [f for f in listed.stdout.split("\0") if f]
link_re = re.compile(
    r'(?<!\!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)|!\[[^\]]*\]\(([^)\s]+)\)'
    r'|<img[^>]*src="([^"]+)"|<source[^>]*srcset="([^"]+)"|href="([^"]+)"'
)
FENCE = re.compile(r"^\s*(```|~~~)")


def fence_step(line, open_marker):
    """The fence marker that is open after this line (None outside code); a fence closes only on its own marker."""
    m = FENCE.match(line)
    if not m:
        return open_marker
    if open_marker is None:
        return m.group(1)
    return None if m.group(1) == open_marker else open_marker


def slug(h):
    h = h.strip().lower()
    h = re.sub(r"[`*_~]", "", h)
    h = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", h)
    return "".join("-" if ch == " " else ch for ch in h if ch.isalnum() or ch in "-_ ")


anchor_cache = {}


def anchors(path):
    if path in anchor_cache:
        return anchor_cache[path]
    found, counts, infence = set(), {}, None
    for line in open(path, encoding="utf-8"):
        infence = fence_step(line, infence)
        if infence or FENCE.match(line):
            continue
        m = re.match(r"^(#{1,6})\s+(.*?)\s*#*\s*$", line)
        if m:
            b = slug(m.group(2))
            n = counts.get(b, 0)
            counts[b] = n + 1
            found.add(b if n == 0 else f"{b}-{n}")
        found.update(re.findall(r'<a\s+(?:name|id)="([^"]+)"', line))
    anchor_cache[path] = found
    return found


bad = []
for f in files:
    p = os.path.join(root, f)
    infence = None
    for i, line in enumerate(open(p, encoding="utf-8"), 1):
        infence = fence_step(line, infence)
        if infence or FENCE.match(line):
            continue
        for m in link_re.finditer(re.sub(r"`[^`]*`", "", line)):
            t = next(g for g in m.groups() if g).split(" ")[0]
            if re.match(r"^[a-z]+:", t) or t.startswith("//"):
                continue
            path, _, frag = t.partition("#")
            target = os.path.normpath(os.path.join(os.path.dirname(p), unquote(path))) if path else p
            if path and not os.path.exists(target):
                bad.append(f"{f}:{i}: missing file -> {t}")
                continue
            if frag and os.path.isfile(target) and target.endswith(".md") and frag.lower() not in anchors(target):
                bad.append(f"{f}:{i}: missing anchor -> {t}")
print(len(files), "files checked")
print("\n".join(bad) if bad else "no broken links")
