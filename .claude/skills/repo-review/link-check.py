"""Report broken relative links and anchors in tracked Markdown files.

Usage: python3 -I .claude/skills/repo-review/link-check.py <repo root>
"""
import os, re, subprocess, sys, unicodedata
root = sys.argv[1]
files = subprocess.run(["git", "-C", root, "ls-files", "*.md"], capture_output=True, text=True).stdout.split()
link_re = re.compile(r'(?<!\!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)|!\[[^\]]*\]\(([^)\s]+)\)|<img[^>]*src="([^"]+)"|<source[^>]*srcset="([^"]+)"|href="([^"]+)"')

def slug(h):
    h = h.strip().lower()
    h = re.sub(r'[`*_~]', '', h)
    h = re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', h)
    out = []
    for ch in h:
        if ch.isalnum() or ch in '-_' : out.append(ch)
        elif ch == ' ': out.append('-')
    return ''.join(out)

anchor_cache = {}
def anchors(path):
    if path in anchor_cache: return anchor_cache[path]
    s = set(); counts = {}
    infence = False
    for line in open(path, encoding='utf-8'):
        if line.lstrip().startswith('```'): infence = not infence; continue
        if infence: continue
        m = re.match(r'^(#{1,6})\s+(.*?)\s*#*\s*$', line)
        if m:
            b = slug(m.group(2)); n = counts.get(b, 0); counts[b] = n + 1
            s.add(b if n == 0 else f"{b}-{n}")
        for a in re.findall(r'<a\s+(?:name|id)="([^"]+)"', line): s.add(a)
    anchor_cache[path] = s; return s

bad = []
for f in files:
    p = os.path.join(root, f)
    infence = False
    for i, line in enumerate(open(p, encoding='utf-8'), 1):
        if line.lstrip().startswith('```'): infence = not infence; continue
        if infence: continue
        line2 = re.sub(r'`[^`]*`', '', line)
        for m in link_re.finditer(line2):
            t = next(g for g in m.groups() if g)
            if re.match(r'^[a-z]+:', t) or t.startswith('//'): continue
            t = t.split(' ')[0]
            path, _, frag = t.partition('#')
            target = os.path.normpath(os.path.join(os.path.dirname(p), path)) if path else p
            if path and not os.path.exists(target):
                bad.append(f"{f}:{i}: missing file -> {t}"); continue
            if frag and os.path.isfile(target) and target.endswith('.md'):
                if frag.lower() not in anchors(target):
                    bad.append(f"{f}:{i}: missing anchor -> {t}")
print(len(files), "files checked")
print("\n".join(bad) if bad else "no broken links")
