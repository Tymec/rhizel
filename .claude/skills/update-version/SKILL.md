---
name: update-version
description: Use when the owner asks to release, bump or update the version to X.Y.Z. Checks the version (never a downgrade; a jump only with the owner's justification), opens a release PR that moves the changelog and updates the docs that name versions, and after the owner's merge tags the release and runs the deploy the local instructions describe.
argument-hint: "X.Y.Z"
disable-model-invocation: true
---

# Update version

Cut release `$ARGUMENTS` through a pull request. The script that does the mechanical parts is
`scripts/release.sh` (`check`, `prepare`, `tag`); read its header once.

**Gates:** running this skill is the go to push the release branch and open the PR. **The merge needs the owner's
word** (or they merge it themselves); that word also covers the tag and the deploy that follow, so don't ask
again unless something fails. Never pass `--allow-jump` without the owner's answer from step 1, and never retry a
refused version with a different one on your own.

## 1. Check the version

Run `mise exec -- scripts/release.sh check X.Y.Z` from the main worktree (or any worktree; it reads
`origin/main` and the tags).

- **Exit 0:** go on.
- **Exit 1 (not newer, or the tag exists):** decline. Tell the owner the latest release, that a release never goes
  back or repeats, and the next ones the script printed. Do nothing else. A rollback is a deploy of the older
  image, not a new version: point to the local deploy notes' rollback steps if they exist.
- **Exit 2 (not a version, or a wrong flag):** say what was wrong (the message says) and ask for X.Y.Z.
- **Exit 3 (a jump: a major bump, or skipping versions):** ask the owner with `AskUserQuestion` whether they're
  sure, and say what it costs:
  - the version is public and permanent: tags, the GitHub release, image tags and "What's new" in every install;
  - it can't be taken back by a smaller number later (step 1 refuses that);
  - a major (`1.0.0`, or `X+1.0.0`) tells users the app is stable or broke compatibility, so it should match
    what the project means by it (for example its roadmap's definition of 1.0);
  - skipped numbers look like missing releases.

  Go on only if the owner confirms and gives a reason. Put the reason in the PR body, and use `--allow-jump` in
  step 2. Otherwise stop and offer the next patch or minor.
- **Exit 4 (git or the repo stopped it, e.g. offline):** report the message; fix it or ask, then check again.

## 2. Prepare the release branch

1. Start a branch `release/vX.Y.Z` from an up-to-date `origin/main`, in its own worktree if the project works in
   worktrees (follow the local instructions). Install dependencies if it's a new worktree (`prepare` runs the
   changelog shape test).
2. Read what's going out: `git log --oneline <last tag>..origin/main` and the merged PRs since the last tag.
3. Edit, skipping what doesn't apply:
   - `CHANGELOG.md` "Coming next": one plain line per user-visible change in this release. Add what's missing,
     drop internal-only lines, keep the wording for growers (no code names, no ticket ids).
   - `docs/spec/05-roadmap.md` and the README roadmap: milestones shipping in this release say "released in
     X.Y.Z" the way earlier rows do; "Done" lists match.
   - Design docs of features in this release: their status line gets "(released in X.Y.Z)", like earlier ones.
   - Anything else that states the current version (search for the previous version string).
4. If those edits changed more than Markdown, run the project's pre-commit checks (lint, typecheck, tests). Then
   commit them (one commit, `docs: vX.Y.Z release notes and statuses`): `prepare` refuses uncommitted changes.
5. `mise exec -- scripts/release.sh prepare X.Y.Z --dry-run [--allow-jump]` and show the notes, then the same
   without `--dry-run`: it moves "Coming next" under `## X.Y.Z — <today>` and commits `release: vX.Y.Z`.

## 3. Open the release PR

- Push the branch and open a PR titled `Release vX.Y.Z` with the PR template filled: the release notes, the
  docs touched, and for a jump the owner's reason.
- Wait for CI on the PR's head (match the full SHA). Fix anything red on the branch.
- Tell the owner it's ready and wait for their word to merge. A release PR changes no code, so a separate code
  review isn't needed unless the edits in 2.3 touched more than docs.

## 4. After the merge: tag and release

On the owner's word: squash merge (`gh pr merge --squash`) unless they merged it themselves. Then go straight on,
in the main worktree:

1. `git pull --ff-only`, then `mise exec -- scripts/release.sh tag X.Y.Z` (it has no dry run). It tags the merge
   commit, pushes the tag and creates the GitHub release from the changelog section. It stops if "Coming next" on
   `main` isn't empty: something merged after the release PR would ship in this image unlisted. Tell the owner,
   move those lines into the `X.Y.Z` section with a small docs PR (on their word to merge it), then run `tag`
   again. If it exits 4 after "the GitHub release wasn't made", the tag is already pushed: run the
   `gh release create … --notes-file …` command it printed, and don't run `tag` again (it would say the tag
   exists, which here is not a refused version).
2. Wait for the tag's CI run (it publishes the `X.Y.Z` image) to pass.

## 5. Deploy

If the local instructions (`CLAUDE.local.md` or what it points to) describe a deploy, run it now as they say,
including their pre-deploy safety steps, and verify everything they list afterwards (health, version, logs,
migrations). Report the result with the evidence. If there are no local deploy instructions, stop after step 4 and
say the image is published.

If something fails, follow the local rollback steps and tell the owner; never delete the tag or the release on your
own.
