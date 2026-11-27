#!/usr/bin/env bash
# Releases go through a pull request, in two steps (the check is part of both):
#
#   mise exec -- scripts/release.sh check   X.Y.Z [--allow-jump]
#   mise exec -- scripts/release.sh prepare X.Y.Z [--allow-jump] [--dry-run]
#   mise exec -- scripts/release.sh tag     X.Y.Z
#
# check    says whether X.Y.Z can follow the newest vX.Y.Z tag (any branch). Not newer (a downgrade or the same
#          version): refused, always. Newer but not the next patch or minor (a major bump, or skipping versions):
#          refused unless --allow-jump, which only the owner can ask for.
# prepare  on a release branch based on an up-to-date origin/main: moves CHANGELOG.md's "Coming next" lines under
#          "## X.Y.Z — <today>" and commits only CHANGELOG.md ("release: vX.Y.Z"). Push it and open the PR yourself.
#          --dry-run prints the new section and changes nothing.
# tag      after the PR is squash merged, on main at origin/main: tags HEAD vX.Y.Z, pushes the tag (CI then publishes
#          the :X.Y.Z image) and creates the GitHub release with that section as its notes. It has no dry run.
#
# Exit codes: 0 ok · 1 the version is refused (not newer, or the tag exists) · 2 bad arguments ·
#             3 a jump that needs --allow-jump · 4 anything else stopped it (git, the changelog, the branch).
set -euo pipefail
# A command that fails unguarded (git, gh) is "anything else", never a refusal.
trap 'exit 4' ERR

usage() {
  echo "usage: $0 check X.Y.Z [--allow-jump] | prepare X.Y.Z [--allow-jump] [--dry-run] | tag X.Y.Z" >&2
  exit 2
}
[[ $# -ge 2 ]] || usage
cmd=$1
version=$2
shift 2
allow_jump=false
dry=false
for a in "$@"; do
  case $cmd:$a in
    check:--allow-jump | prepare:--allow-jump) allow_jump=true ;;
    prepare:--dry-run) dry=true ;;
    *) usage ;;
  esac
done
[[ $cmd == check || $cmd == prepare || $cmd == tag ]] || usage
# No leading zeros: 0.3.00 would be 0.3.0 again, and 08 isn't a number to bash.
num='(0|[1-9][0-9]*)'
semver="^$num\\.$num\\.$num\$"
[[ $version =~ $semver ]] || { echo "Not a version: $version (want X.Y.Z, no leading zeros)" >&2; exit 2; }

cd "$(git rev-parse --show-toplevel)"
fail() { echo "release: $*" >&2; exit 4; }
refuse() { echo "release: $*" >&2; exit 1; }

git fetch -q origin main --tags || fail "couldn't fetch origin (offline, or a local tag clashes with the remote)"
# The newest release tag anywhere, not only on main: a tag on a branch still counts against a downgrade.
last=$(git tag -l 'v[0-9]*' | sed 's/^v//' | grep -E "$semver" | sort -V | tail -1 || true)

newer() { [[ $1 != "$2" && $(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -1) == "$1" ]]; }
next_ones() {
  local M m p
  IFS=. read -r M m p <<<"$last"
  echo "$M.$m.$((p + 1)) or $M.$((m + 1)).0"
}

check_version() {
  git rev-parse -q --verify "refs/tags/v$version" >/dev/null &&
    refuse "v$version already exists; the next ones are $(next_ones)"
  # No release yet: any first version goes.
  [[ -z $last ]] && return 0
  newer "$version" "$last" ||
    refuse "$version isn't newer than v$last: a release never goes back or repeats (next: $(next_ones))"
  local M m p
  IFS=. read -r M m p <<<"$last"
  if [[ $version != "$M.$m.$((p + 1))" && $version != "$M.$((m + 1)).0" ]] && ! $allow_jump; then
    echo "release: $version is a jump from v$last (the next ones are $(next_ones))." >&2
    echo "release: rerun with --allow-jump only once the owner has confirmed it on purpose." >&2
    exit 3
  fi
}

# The "- " lines under the CHANGELOG.md heading that is exactly $1, or $1 followed by a space.
section() { awk -v h="$1" '$0 == h || index($0, h " ") == 1 {on=1; next} /^## /{on=0} on && /^- /' CHANGELOG.md; }
coming() { awk '/^## Coming next$/{on=1; next} /^## /{on=0} on && /^- /' CHANGELOG.md; }

case $cmd in
  check)
    check_version
    echo "release: $version can follow ${last:+v}${last:-nothing}."
    ;;

  prepare)
    check_version
    branch=$(git branch --show-current)
    [[ -n $branch && $branch != main ]] || fail "prepare runs on a release branch, not on main"
    git diff --quiet HEAD -- CHANGELOG.md || fail "CHANGELOG.md has uncommitted changes"
    # The release commit holds CHANGELOG.md only; anything staged would ride along into it.
    git diff --cached --quiet || fail "there are staged changes; commit or unstage them first"
    git merge-base --is-ancestor origin/main HEAD || fail "this branch is behind origin/main; rebase first"
    grep -qx '## Coming next' CHANGELOG.md || fail "CHANGELOG.md has no \"## Coming next\" heading"

    notes=$(coming)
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
    if ! out=$(pnpm -F @rhizel/shared exec vitest run test/changelog.test.ts 2>&1); then
      git checkout -- CHANGELOG.md
      echo "$out" | tail -20 >&2
      fail "the changelog test failed (output above; a fresh worktree needs 'pnpm install'); nothing changed"
    fi
    if ! git commit -q -m "release: v$version" -- CHANGELOG.md; then
      git checkout -- CHANGELOG.md
      fail "the commit failed (is a git identity set?); CHANGELOG.md is back as it was"
    fi
    echo "Prepared v$version on $branch. Push it, open the release PR, and run 'tag $version' on main once it's merged."
    ;;

  tag)
    [[ $(git branch --show-current) == main ]] || fail "tag runs on main, after the release PR is merged"
    [[ $(git rev-parse HEAD) == $(git rev-parse origin/main) ]] || fail "main isn't at origin/main; pull first"
    git rev-parse -q --verify "refs/tags/v$version" >/dev/null && refuse "v$version already exists"
    if [[ -n $last ]]; then newer "$version" "$last" || refuse "$version isn't newer than v$last"; fi
    # The merged PR checked the jump; the tag only has to land on a main that holds this release's section.
    notes=$(section "## $version —")
    [[ -n $notes ]] || fail "CHANGELOG.md on main has no \"## $version — <date>\" section: is the release PR merged?"
    # Something merged after the release PR would ship in this image while the changelog still calls it coming.
    [[ -z $(coming) ]] ||
      fail "\"Coming next\" on main isn't empty: something merged after the release PR. Move it into $version (a small PR) or release it next."
    git tag -a "v$version" -m "v$version"
    if ! git push origin "v$version"; then
      git tag -d "v$version" >/dev/null
      fail "the tag push failed; nothing left this machine"
    fi
    if ! gh release create "v$version" --title "v$version" --notes "$notes"; then
      notes_file=$(mktemp)
      printf '%s\n' "$notes" >"$notes_file"
      echo "release: v$version is pushed (CI builds the image), but the GitHub release wasn't made. Finish with:" >&2
      echo "  gh release create v$version --title v$version --notes-file $notes_file" >&2
      exit 4
    fi
    echo "Released v$version. CI publishes the image tagged $version once its checks pass."
    ;;
esac
