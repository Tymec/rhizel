#!/usr/bin/env bash
# Cut a release: mise exec -- scripts/release.sh X.Y.Z [--dry-run]
#
# Moves CHANGELOG.md's "Coming next" lines under "## X.Y.Z — <today>", commits only CHANGELOG.md, tags vX.Y.Z,
# pushes main and the tag (CI then publishes the :X.Y.Z image), and creates the GitHub release with those lines
# as its notes. --dry-run prints the new changelog section and changes nothing.
set -euo pipefail

usage() { echo "usage: $0 X.Y.Z [--dry-run]" >&2; exit 2; }
[[ $# -ge 1 ]] || usage
version=$1
dry=false
[[ ${2:-} == "--dry-run" ]] && dry=true
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Not a version: $version (want X.Y.Z)" >&2; exit 2; }

cd "$(git rev-parse --show-toplevel)"
fail() { echo "release: $*" >&2; exit 1; }

[[ $(git branch --show-current) == main ]] || fail "not on main"
git diff --quiet HEAD -- CHANGELOG.md || fail "CHANGELOG.md has uncommitted changes"
git rev-parse -q --verify "refs/tags/v$version" >/dev/null && fail "v$version already exists"
last=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || true)
if [[ -n $last ]]; then
  newest=$(printf '%s\n%s\n' "${last#v}" "$version" | sort -V | tail -1)
  [[ $newest == "$version" && ${last#v} != "$version" ]] || fail "$version isn't newer than $last"
fi

# The lines under "## Coming next", up to the next heading.
notes=$(awk '/^## Coming next$/{on=1; next} /^## /{on=0} on && /^- /' CHANGELOG.md)
[[ -n $notes ]] || fail "\"Coming next\" in CHANGELOG.md is empty: nothing to release"

today=$(date +%F)
new=$(awk -v head="## $version — $today" '{print} /^## Coming next$/{print ""; print head}' CHANGELOG.md)

if $dry; then
  echo "Would release v$version ($today) with these notes:"
  echo "$notes"
  exit 0
fi

printf '%s\n' "$new" > CHANGELOG.md
# The shape test reads the real file: a broken changelog stops the release here.
if ! pnpm -F @rhizel/shared exec vitest run test/changelog.test.ts >/dev/null; then
  git checkout -- CHANGELOG.md
  fail "the new CHANGELOG.md doesn't parse; nothing changed"
fi

git add CHANGELOG.md
git commit -q -m "release: v$version"
git tag -a "v$version" -m "v$version"
git push origin main "v$version"
gh release create "v$version" --title "v$version" --notes "$notes"
echo "Released v$version. CI publishes the image tagged $version once its checks pass."
