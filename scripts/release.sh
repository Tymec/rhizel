#!/usr/bin/env bash
# Releases go through a pull request, in two steps (the check is part of both):
#
#   mise exec -- scripts/release.sh check   X.Y.Z [--allow-jump]
#   mise exec -- scripts/release.sh prepare X.Y.Z [--allow-jump] [--dry-run]
#   mise exec -- scripts/release.sh tag     X.Y.Z
#
# check    says whether X.Y.Z can follow the latest vX.Y.Z tag. Not newer (a downgrade or the same version): refused,
#          always (exit 1). Newer but not the next patch or minor (a major bump, or skipping versions): refused
#          unless --allow-jump (exit 3), which only the owner can ask for.
# prepare  on a release branch based on an up-to-date origin/main: moves CHANGELOG.md's "Coming next" lines under
#          "## X.Y.Z — <today>" and commits only CHANGELOG.md ("release: vX.Y.Z"). Push it and open the PR yourself.
#          --dry-run prints the new section and changes nothing.
# tag      after the PR is squash merged, on main at origin/main: tags HEAD vX.Y.Z, pushes the tag (CI then publishes
#          the :X.Y.Z image) and creates the GitHub release with that section as its notes.
set -euo pipefail

usage() {
  echo "usage: $0 check|prepare|tag X.Y.Z [--allow-jump] [--dry-run]" >&2
  exit 2
}
[[ $# -ge 2 ]] || usage
cmd=$1
version=$2
shift 2
allow_jump=false
dry=false
for a in "$@"; do
  case $a in
    --allow-jump) allow_jump=true ;;
    --dry-run) dry=true ;;
    *) usage ;;
  esac
done
[[ $cmd == check || $cmd == prepare || $cmd == tag ]] || usage
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Not a version: $version (want X.Y.Z)" >&2; exit 2; }

cd "$(git rev-parse --show-toplevel)"
fail() { echo "release: $*" >&2; exit 1; }

git fetch -q origin main --tags
last=$(git describe --tags --abbrev=0 --match 'v[0-9]*' origin/main 2>/dev/null || true)

newer() { [[ $1 != "$2" && $(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -1) == "$1" ]]; }

check_version() {
  git rev-parse -q --verify "refs/tags/v$version" >/dev/null && fail "v$version already exists"
  [[ -z $last ]] && return 0
  local prev=${last#v}
  newer "$version" "$prev" || fail "$version isn't newer than $last: a release never goes back or repeats"
  local pM pm pp
  IFS=. read -r pM pm pp <<<"$prev"
  local next_patch="$pM.$pm.$((pp + 1))" next_minor="$pM.$((pm + 1)).0"
  if [[ $version != "$next_patch" && $version != "$next_minor" ]] && ! $allow_jump; then
    echo "release: $version is a jump from $last (the next ones are $next_patch or $next_minor)." >&2
    echo "release: rerun with --allow-jump only once the owner has confirmed it on purpose." >&2
    exit 3
  fi
}

# The "- " lines of the CHANGELOG.md section whose heading is $1 (exactly, or followed by a space).
section() { awk -v h="$1" '$0 == h || index($0, h " ") == 1 {on=1; next} /^## /{on=0} on && /^- /' CHANGELOG.md; }

case $cmd in
  check)
    check_version
    echo "release: $version can follow ${last:-nothing}."
    ;;

  prepare)
    check_version
    branch=$(git branch --show-current)
    [[ -n $branch && $branch != main ]] || fail "prepare runs on a release branch, not on main"
    git diff --quiet HEAD -- CHANGELOG.md || fail "CHANGELOG.md has uncommitted changes"
    # The release commit holds CHANGELOG.md only; anything staged would ride along into it.
    git diff --cached --quiet || fail "there are staged changes; commit or unstage them first"
    git merge-base --is-ancestor origin/main HEAD || fail "this branch is behind origin/main; rebase first"

    notes=$(section "## Coming next")
    [[ -n $notes ]] || fail "\"Coming next\" in CHANGELOG.md is empty: nothing to release"
    today=$(date +%F)
    new=$(awk -v head="## $version — $today" '{print} /^## Coming next$/{print ""; print head}' CHANGELOG.md)
    if $dry; then
      echo "Would prepare v$version ($today) with these notes:"
      echo "$notes"
      exit 0
    fi
    printf '%s\n' "$new" >CHANGELOG.md
    # The shape test reads the real file: a broken changelog stops the release here.
    if ! pnpm -F @rhizel/shared exec vitest run test/changelog.test.ts >/dev/null; then
      git checkout -- CHANGELOG.md
      fail "the new CHANGELOG.md doesn't parse; nothing changed"
    fi
    git commit -q -m "release: v$version" -- CHANGELOG.md
    echo "Prepared v$version on $branch. Push it, open the release PR, and run 'tag $version' on main once it's merged."
    ;;

  tag)
    [[ $(git branch --show-current) == main ]] || fail "tag runs on main, after the release PR is merged"
    [[ $(git rev-parse HEAD) == $(git rev-parse origin/main) ]] || fail "main isn't at origin/main; pull first"
    git rev-parse -q --verify "refs/tags/v$version" >/dev/null && fail "v$version already exists"
    if [[ -n $last ]]; then newer "$version" "${last#v}" || fail "$version isn't newer than $last"; fi
    # The merged PR checked the jump; the tag only has to land on a main that holds this release's section.
    notes=$(section "## $version —")
    [[ -n $notes ]] || fail "CHANGELOG.md on main has no \"## $version — <date>\" section: is the release PR merged?"
    git tag -a "v$version" -m "v$version"
    if ! git push origin "v$version"; then
      git tag -d "v$version" >/dev/null
      fail "the tag push failed; nothing left this machine"
    fi
    if ! gh release create "v$version" --title "v$version" --notes "$notes"; then
      echo "release: v$version is pushed (CI builds the image), but the GitHub release wasn't made. Finish with:" >&2
      echo "  gh release create v$version --title v$version --notes-file <(git show v$version:CHANGELOG.md | awk '/^## $version /{on=1; next} /^## /{on=0} on && /^- /')" >&2
      exit 1
    fi
    echo "Released v$version. CI publishes the image tagged $version once its checks pass."
    ;;
esac
