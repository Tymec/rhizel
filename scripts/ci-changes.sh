#!/usr/bin/env bash
# Prints code=false when every file changed since <base> is documentation or the landing page (site/,
# deployed by its own workflow): nothing a test reads or the image ships. Otherwise code=true. Anything unclear counts as code.
set -euo pipefail

base="${1:-}"
if [[ -z $base ]] || ! git merge-base --is-ancestor "$base" HEAD 2>/dev/null; then
  echo "code=true"
  exit 0
fi

# --no-renames: moving a file out of the code into docs/ must still show the deletion.
files="$(git -c core.quotePath=false diff --name-only --no-renames "$base" HEAD)"
code=false
while IFS= read -r file; do
  case "$file" in
    # Read by tests, or served by the app (server/src/mcp/resources.ts).
    CHANGELOG.md | docs/grow/* | docs/build-template.md | docs/spec/06-water-safety.md | docs/spec/07-system-model.md) code=true ;;
    docs/* | *.md | site/*) ;;
    *) code=true ;;
  esac
done <<<"$files"
echo "code=$code"
